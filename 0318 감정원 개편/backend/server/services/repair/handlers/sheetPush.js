const { pool, ensureRepairTables } = require("../db");
const repairConstants = require("../constants");
const repairUtils = require("../utils");
const repairSheets = require("../sheets");
const repairItems = require("../items");
const overviewSync = require("../overviewSync");
const vendorSheetSync = require("../vendorSheetSync");

const { VENDOR_ACTIVE_SHEET_NAME, REPAIR_CASE_STATES } = repairConstants;
const { parseGoogleSheetLink, formatDateForSheet } = repairUtils;
const { fetchRepairItemWithMeta } = repairItems;
const { syncRepairDailyOverviewSheetSafe } = overviewSync;
const { pushRepairCaseToDecisionSheet } = vendorSheetSync;
const { upsertVendorSheetRow, sortVendorSheetRowsByBidDate } = repairSheets;

async function pushExternalSheet(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const caseId = Number(req.params?.id);
    if (!caseId) {
      return res.status(400).json({ ok: false, message: "case id가 필요합니다." });
    }

    await conn.beginTransaction();
    const loginId = String(req.session?.user?.login_id || "admin");
    const pushed = await pushRepairCaseToDecisionSheet({
      conn,
      caseId,
      loginId,
      expectedDecisionType: "EXTERNAL",
    });
    if (!pushed.ok) {
      await conn.rollback();
      return res.status(400).json({ ok: false, message: pushed.error });
    }

    await conn.commit();
    const overview = await syncRepairDailyOverviewSheetSafe(conn, "push-external-sheet");
    res.json({
      ok: true,
      message: pushed.created
        ? "외주시트 전송 완료 (신규 행 추가)"
        : "외주시트 전송 완료 (기존 행 갱신)",
      result: {
        caseId,
        barcode: pushed.barcode,
        created: !!pushed.created,
        overviewSynced: !!overview.ok,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair external push error:", error);
    res.status(500).json({ ok: false, message: "외주시트 전송 실패" });
  } finally {
    conn.release();
  }
}

async function pushInternalSheet(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const caseId = Number(req.params?.id);
    if (!caseId) {
      return res.status(400).json({ ok: false, message: "case id가 필요합니다." });
    }

    await conn.beginTransaction();
    const loginId = String(req.session?.user?.login_id || "admin");
    const pushed = await pushRepairCaseToDecisionSheet({
      conn,
      caseId,
      loginId,
      expectedDecisionType: "INTERNAL",
    });
    if (!pushed.ok) {
      await conn.rollback();
      return res.status(400).json({ ok: false, message: pushed.error });
    }

    await conn.commit();
    const overview = await syncRepairDailyOverviewSheetSafe(conn, "push-internal-sheet");
    res.json({
      ok: true,
      message: pushed.created
        ? "내부시트 전송 완료 (신규 행 추가)"
        : "내부시트 전송 완료 (기존 행 갱신)",
      result: {
        caseId,
        barcode: pushed.barcode,
        created: !!pushed.created,
        overviewSynced: !!overview.ok,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair internal push error:", error);
    res.status(500).json({ ok: false, message: "내부시트 전송 실패" });
  } finally {
    conn.release();
  }
}

async function pushPendingExternalSheets(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const force = req.body?.force === true;
    const vendorName = String(req.body?.vendorName || "").trim();
    const loginId = String(req.session?.user?.login_id || "admin");

    const where = [
      `rc.decision_type = 'EXTERNAL'`,
      `rc.case_state IN ('DRAFT', 'READY_TO_SEND', 'PROPOSED', 'ACCEPTED')`,
    ];
    const params = [];
    if (!force) {
      where.push(`rc.external_sent_at IS NULL`);
    }
    if (vendorName) {
      where.push(`rc.vendor_name = ?`);
      params.push(vendorName);
    }

    const [rows] = await conn.query(
      `
      SELECT
        rc.id,
        rc.item_id,
        rc.case_state,
        rc.vendor_name,
        rc.repair_note,
        rc.repair_amount,
        rc.repair_eta,
        i.internal_barcode,
        i.external_barcode,
        rv.sheet_url,
        rv.sheet_id,
        rv.sheet_gid
      FROM wms_repair_cases rc
      INNER JOIN wms_items i
        ON i.id = rc.item_id
      LEFT JOIN wms_repair_vendors rv
        ON rv.name = rc.vendor_name
      WHERE ${where.join(" AND ")}
      ORDER BY rc.updated_at DESC
      LIMIT 200
      `,
      params,
    );

    let successCount = 0;
    const failed = [];
    for (const row of rows) {
      const barcode = String(row.internal_barcode || row.external_barcode || "").trim();
      if (!barcode) {
        failed.push({ caseId: row.id, reason: "바코드 없음" });
        continue;
      }
      const parsedSheet = parseGoogleSheetLink(row.sheet_url);
      const sheetId = row.sheet_id || parsedSheet.sheetId;
      const sheetGid = row.sheet_gid || parsedSheet.sheetGid;
      if (!sheetId) {
        failed.push({ caseId: row.id, reason: "업체 시트 링크 미등록" });
        continue;
      }
      try {
        const item = await fetchRepairItemWithMeta(conn, row.item_id);
        const pushed = await upsertVendorSheetRow({
          sheetId,
          sheetGid,
          sheetName: VENDOR_ACTIVE_SHEET_NAME,
          barcode,
          bidDate: formatDateForSheet(item?.scheduled_at),
          productTitle: item?.product_title || "",
          customerName: item?.company_name || item?.member_name || "",
          repairNote: row.repair_note || "",
          workPeriod: row.repair_eta || "",
          vendorName: row.vendor_name || "",
          productImage: item?.product_image || "",
          progressFlag:
            String(row.case_state || "").toUpperCase() === REPAIR_CASE_STATES.ACCEPTED
              ? "TRUE"
              : "FALSE",
        });
        if (pushed?.error) {
          failed.push({ caseId: row.id, reason: pushed.error });
          continue;
        }
        const sorted = await sortVendorSheetRowsByBidDate({
          sheetId,
          sheetGid,
          sheetName: VENDOR_ACTIVE_SHEET_NAME,
          fallbackToFirst: true,
        });
        if (!sorted?.ok) {
          failed.push({ caseId: row.id, reason: sorted.error || "시트 정렬 실패" });
          continue;
        }
        await conn.query(
          `
          UPDATE wms_repair_cases
          SET external_sent_at = NOW(),
              updated_by = ?,
              updated_at = NOW()
          WHERE id = ?
          `,
          [loginId, row.id],
        );
        successCount += 1;
      } catch (error) {
        failed.push({
          caseId: row.id,
          reason: error?.message || "알 수 없는 오류",
        });
      }
    }

    const overview = await syncRepairDailyOverviewSheetSafe(conn, "push-external-sheet-batch");
    res.json({
      ok: true,
      message: `외주시트 일괄전송 완료: 성공 ${successCount}건 / 실패 ${failed.length}건`,
      result: {
        total: rows.length,
        success: successCount,
        failedCount: failed.length,
        failed: failed.slice(0, 20),
        overviewSynced: !!overview.ok,
      },
    });
  } catch (error) {
    console.error("repair external batch push error:", error);
    res.status(500).json({ ok: false, message: "외주시트 일괄전송 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  pushExternalSheet,
  pushInternalSheet,
  pushPendingExternalSheets,
};

