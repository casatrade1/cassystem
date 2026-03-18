const { pool, ensureRepairTables } = require("../db");
const repairConstants = require("../constants");
const repairUtils = require("../utils");
const repairSheets = require("../sheets");
const repairItems = require("../items");
const overviewSync = require("../overviewSync");

const { REPAIR_CASE_STATES, VENDOR_ACTIVE_SHEET_NAME } = repairConstants;
const {
  parseGoogleSheetLink,
  formatDateForSheet,
  toAmount,
  buildProposalText,
} = repairUtils;
const { fetchVendorSheetQuote, upsertVendorSheetRow } = repairSheets;
const { fetchRepairItemWithMeta } = repairItems;
const { syncRepairDailyOverviewSheetSafe } = overviewSync;

async function syncExternalQuote(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const caseId = Number(req.params?.id);
    if (!caseId) {
      return res.status(400).json({ ok: false, message: "case id가 필요합니다." });
    }

    await conn.beginTransaction();
    const [rows] = await conn.query(
      `
      SELECT
        rc.id,
        rc.item_id,
        rc.case_state,
        rc.decision_type,
        rc.vendor_name,
        rc.repair_note,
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
      WHERE rc.id = ?
      LIMIT 1
      FOR UPDATE
      `,
      [caseId],
    );
    const row = rows[0];
    if (!row) {
      await conn.rollback();
      return res.status(404).json({ ok: false, message: "수선건을 찾을 수 없습니다." });
    }
    if (row.decision_type !== "EXTERNAL") {
      await conn.rollback();
      return res
        .status(400)
        .json({ ok: false, message: "외부수선 건만 동기화할 수 있습니다." });
    }
    if (
      [REPAIR_CASE_STATES.ARRIVED, REPAIR_CASE_STATES.PRE_ARRIVAL].includes(
        String(row.case_state || "").trim().toUpperCase(),
      )
    ) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "1단계(국내도착) 건은 외주시트 동기화 대상이 아닙니다.",
      });
    }

    const barcode = String(row.internal_barcode || row.external_barcode || "").trim();
    if (!barcode) {
      await conn.rollback();
      return res
        .status(400)
        .json({ ok: false, message: "내부바코드가 없어 동기화할 수 없습니다." });
    }

    const parsedSheet = parseGoogleSheetLink(row.sheet_url);
    const sheetId = row.sheet_id || parsedSheet.sheetId;
    const sheetGid = row.sheet_gid || parsedSheet.sheetGid;
    if (!sheetId) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "업체 시트 링크가 등록되지 않았습니다. 업체 설정에서 시트 링크를 등록하세요.",
      });
    }

    const quote = await fetchVendorSheetQuote({
      sheetId,
      sheetGid,
      sheetName: VENDOR_ACTIVE_SHEET_NAME,
      fallbackToFirst: true,
      barcode,
    });
    if (quote?.error) {
      const quoteErrorText = String(quote.error || "");
      const shouldAutoCreateRow =
        (quoteErrorText.includes("시트에서 바코드") && quoteErrorText.includes("행을 찾지 못했습니다")) ||
        quoteErrorText.includes("시트 데이터가 비어 있습니다.") ||
        quoteErrorText.includes("시트 헤더를 찾지 못했습니다");
      if (shouldAutoCreateRow) {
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
          progressFlag: row.case_state === REPAIR_CASE_STATES.ACCEPTED ? "TRUE" : "FALSE",
        });
        if (pushed?.error) {
          await conn.rollback();
          return res.status(500).json({
            ok: false,
            message: `외주시트 재생성 실패: ${pushed.error}`,
          });
        }

        const loginId = String(req.session?.user?.login_id || "admin");
        await conn.query(
          `
          UPDATE wms_repair_cases
          SET external_sent_at = COALESCE(external_sent_at, NOW()),
              updated_by = ?,
              updated_at = NOW()
          WHERE id = ?
          `,
          [loginId, caseId],
        );

        await conn.commit();
        const overview = await syncRepairDailyOverviewSheetSafe(
          conn,
          "sync-external-quote-recreate-row",
        );
        return res.json({
          ok: true,
          message:
            "시트가 비어있거나 바코드 행이 없어 자동으로 생성했습니다. 업체가 견적 입력 후 다시 동기화하세요.",
          result: {
            caseId,
            barcode,
            recreated: true,
            overviewSynced: !!overview.ok,
          },
        });
      }
      await conn.rollback();
      return res.status(404).json({
        ok: false,
        message: quote.error,
      });
    }

    const quoteAmountRawText = String(quote.quoteAmountRaw ?? "").trim();
    const quoteAmount = toAmount(quote.quoteAmountRaw);
    if (quoteAmount === null) {
      if (!quoteAmountRawText) {
        const loginId = String(req.session?.user?.login_id || "admin");
        await conn.query(
          `
          UPDATE wms_repair_cases
          SET external_sent_at = COALESCE(external_sent_at, NOW()),
              external_synced_at = NOW(),
              updated_by = ?,
              updated_at = NOW()
          WHERE id = ?
          `,
          [loginId, caseId],
        );
        await conn.commit();
        const overview = await syncRepairDailyOverviewSheetSafe(
          conn,
          "sync-external-quote-empty-amount",
        );
        return res.json({
          ok: true,
          message:
            "외주시트 행 동기화 완료. 현재 견적이 비어있어 금액 반영은 하지 않았습니다.",
          result: {
            caseId,
            barcode,
            quotePending: true,
            overviewSynced: !!overview.ok,
          },
        });
      }
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "시트 견적금액 형식이 올바르지 않습니다.",
      });
    }

    const addNotes = [];
    if (quote.noteRaw) addNotes.push(String(quote.noteRaw).trim());
    const mergedRepairNote = [String(row.repair_note || "").trim(), ...addNotes]
      .filter(Boolean)
      .join(" / ");
    const mergedRepairEta = String(quote.etaRaw || row.repair_eta || "").trim() || null;

    const item = await fetchRepairItemWithMeta(conn, row.item_id);
    const proposalText = buildProposalText({
      companyName: item?.company_name || item?.member_name,
      productTitle: item?.product_title,
      barcode: item?.internal_barcode || item?.external_barcode || barcode,
      repairNote: mergedRepairNote,
      repairAmount: quoteAmount,
      repairEta: mergedRepairEta,
      vendorName: row.vendor_name,
      scheduledAt: item?.scheduled_at,
    });

    const loginId = String(req.session?.user?.login_id || "admin");
    await conn.query(
      `
      UPDATE wms_repair_cases
      SET repair_amount = ?,
          repair_note = ?,
          repair_eta = ?,
          proposal_text = ?,
          case_state = CASE
            WHEN case_state IN ('PROPOSED', 'ACCEPTED', 'DONE') THEN case_state
            ELSE 'READY_TO_SEND'
          END,
          external_sent_at = COALESCE(external_sent_at, NOW()),
          external_synced_at = NOW(),
          updated_by = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [quoteAmount, mergedRepairNote || null, mergedRepairEta, proposalText, loginId, caseId],
    );

    await conn.commit();
    const overview = await syncRepairDailyOverviewSheetSafe(conn, "sync-external-quote");

    res.json({
      ok: true,
      message:
        Number(quote?.matchedCount || 0) > 1
          ? `외주 시트 견적을 동기화했습니다. (견적완료/고객전송대기, 동일 바코드 ${quote.matchedCount}행 중 R${quote.pickedRowNumber} 사용)`
          : "외주 시트 견적을 동기화했습니다. (견적완료/고객전송대기)",
      result: {
        caseId,
        caseState: REPAIR_CASE_STATES.READY_TO_SEND,
        quoteAmount,
        eta: quote.etaRaw || null,
        note: quote.noteRaw || null,
        barcode,
        matchedCount: Number(quote?.matchedCount || 0),
        pickedRowNumber: quote?.pickedRowNumber || null,
        overviewSynced: !!overview.ok,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair external sync error:", error);
    res.status(500).json({ ok: false, message: "외주 시트 동기화 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  syncExternalQuote,
};
