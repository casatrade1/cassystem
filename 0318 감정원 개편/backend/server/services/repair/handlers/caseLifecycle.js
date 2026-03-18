const { pool, ensureRepairTables } = require("../db");
const repairConstants = require("../constants");
const overviewSync = require("../overviewSync");
const workflow = require("../workflow");
const vendorSheetSync = require("../vendorSheetSync");
const { createOrUpdateSettlement } = require("../../../utils/settlement");
const { deductDeposit, deductLimit } = require("../../../utils/deposit");

const { REPAIR_CASE_STATES } = repairConstants;
const { syncRepairDailyOverviewSheetSafe } = overviewSync;
const { zoneAndStatusByDecision, moveItemToZone, syncBidStatusByLocation } = workflow;
const {
  pushRepairCaseToDecisionSheet,
  removeRepairCaseFromVendorSheets,
} = vendorSheetSync;

function toSettlementDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().split("T")[0];
}

async function fetchBidForRepairBilling(conn, sourceBidType, sourceBidId) {
  const bidType = String(sourceBidType || "").trim().toLowerCase();
  const bidId = Number(sourceBidId);
  if (!bidId || !["live", "direct", "instant"].includes(bidType)) {
    return null;
  }

  if (bidType === "live") {
    const [rows] = await conn.query(
      `
      SELECT
        l.id AS bid_id,
        'live' AS bid_type,
        l.user_id,
        l.repair_requested_at,
        l.repair_fee,
        l.repair_details,
        i.title,
        i.scheduled_date AS settlement_date
      FROM live_bids l
      LEFT JOIN crawled_items i
        ON i.item_id = l.item_id
      WHERE l.id = ?
        AND l.status = 'completed'
      LIMIT 1
      FOR UPDATE
      `,
      [bidId],
    );
    return rows[0] || null;
  }

  if (bidType === "direct") {
    const [rows] = await conn.query(
      `
      SELECT
        d.id AS bid_id,
        'direct' AS bid_type,
        d.user_id,
        d.repair_requested_at,
        d.repair_fee,
        d.repair_details,
        i.title,
        i.scheduled_date AS settlement_date
      FROM direct_bids d
      LEFT JOIN crawled_items i
        ON i.item_id = d.item_id
      WHERE d.id = ?
        AND d.status = 'completed'
      LIMIT 1
      FOR UPDATE
      `,
      [bidId],
    );
    return rows[0] || null;
  }

  const [rows] = await conn.query(
    `
    SELECT
      p.id AS bid_id,
      'instant' AS bid_type,
      p.user_id,
      p.repair_requested_at,
      p.repair_fee,
      p.repair_details,
      i.title,
      p.completed_at AS settlement_date
    FROM instant_purchases p
    LEFT JOIN crawled_items i
      ON i.item_id = p.item_id
    WHERE p.id = ?
      AND p.status = 'completed'
    LIMIT 1
    FOR UPDATE
    `,
    [bidId],
  );
  return rows[0] || null;
}

async function updateBidRepairInfo(conn, bidType, bidId, payload = {}) {
  const table =
    bidType === "live"
      ? "live_bids"
      : bidType === "direct"
        ? "direct_bids"
        : "instant_purchases";
  const { setRequestedAt = false, repairAmount = null, repairDetails = null } = payload;

  if (setRequestedAt) {
    await conn.query(
      `
      UPDATE ${table}
      SET repair_requested_at = NOW(),
          repair_details = ?,
          repair_fee = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [repairDetails || null, repairAmount, Number(bidId)],
    );
    return;
  }

  await conn.query(
    `
    UPDATE ${table}
    SET repair_details = ?,
        repair_fee = ?,
        updated_at = NOW()
    WHERE id = ?
    `,
    [repairDetails || null, repairAmount, Number(bidId)],
  );
}

async function acceptCase(req, res) {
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
        rc.repair_amount,
        rc.repair_eta,
        rv.sheet_url,
        rv.sheet_id,
        rv.sheet_gid,
        i.internal_barcode,
        i.external_barcode,
        i.current_location_code,
        i.current_status,
        i.source_bid_type,
        i.source_bid_id,
        i.source_item_id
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
    if (row.case_state !== REPAIR_CASE_STATES.PROPOSED) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "고객응답대기(PROPOSED) 상태에서만 수락할 수 있습니다.",
      });
    }

    const { zoneCode, actionType } = zoneAndStatusByDecision(row.decision_type);
    const loginId = String(req.session?.user?.login_id || "admin");

    await conn.query(
      `
      UPDATE wms_repair_cases
      SET case_state = ?,
          accepted_at = NOW(),
          rejected_at = NULL,
          updated_by = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [REPAIR_CASE_STATES.ACCEPTED, loginId, caseId],
    );

    await moveItemToZone({
      conn,
      item: row,
      toZoneCode: zoneCode,
      actionType,
      staffName: loginId,
      note:
        row.decision_type === "EXTERNAL"
          ? `외주업체: ${row.vendor_name || "-"}`
          : "내부수선 진행 시작",
    });

    await syncBidStatusByLocation(conn, row, zoneCode);
    await conn.commit();
    let decisionSheetWarning = null;
    if (["INTERNAL", "EXTERNAL"].includes(String(row.decision_type || "").toUpperCase())) {
      try {
        const pushed = await pushRepairCaseToDecisionSheet({
          conn,
          caseId,
          loginId,
          expectedDecisionType: row.decision_type,
        });
        if (!pushed.ok) {
          decisionSheetWarning = `업체시트 동기화 실패: ${pushed.error}`;
        }
      } catch (error) {
        decisionSheetWarning = `업체시트 동기화 실패: ${error?.message || "알 수 없는 오류"}`;
      }
    }
    const overview = await syncRepairDailyOverviewSheetSafe(conn, "accept-case");
    const mergedSheetWarning = decisionSheetWarning || null;

    res.json({
      ok: true,
      message: mergedSheetWarning
        ? `수락 처리되었습니다. 수선 진행 존으로 이동했습니다. (${mergedSheetWarning})`
        : "수락 처리되었습니다. 수선 진행 존으로 이동했습니다.",
      result: {
        caseId,
        zoneCode,
        caseState: REPAIR_CASE_STATES.ACCEPTED,
        sheetProgressWarning: mergedSheetWarning || null,
        overviewSynced: !!overview.ok,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair accept error:", error);
    res.status(500).json({ ok: false, message: "수선 수락 처리 실패" });
  } finally {
    conn.release();
  }
}

async function markSent(req, res) {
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
        rc.repair_note,
        rc.repair_amount,
        i.source_bid_type,
        i.source_bid_id
      FROM wms_repair_cases rc
      INNER JOIN wms_items i
        ON i.id = rc.item_id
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
    if (![REPAIR_CASE_STATES.READY_TO_SEND, REPAIR_CASE_STATES.REJECTED].includes(row.case_state)) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "견적완료/고객전송대기(또는 거절) 단계에서만 전송완료 처리할 수 있습니다.",
      });
    }

    const loginId = String(req.session?.user?.login_id || "admin");
    await conn.query(
      `
      UPDATE wms_repair_cases
      SET case_state = ?,
          proposed_at = NOW(),
          rejected_at = NULL,
          updated_by = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [REPAIR_CASE_STATES.PROPOSED, loginId, caseId],
    );

    const repairAmount = Number(row.repair_amount || 0);
    const bid = await fetchBidForRepairBilling(
      conn,
      row.source_bid_type,
      row.source_bid_id,
    );
    if (!bid || !bid.user_id) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "연결된 낙찰 정보가 없어 청구를 처리할 수 없습니다.",
      });
    }

    const isFirstCharge = !bid.repair_requested_at;
    if (isFirstCharge && repairAmount > 0) {
      const [accounts] = await conn.query(
        `
        SELECT account_type
        FROM user_accounts
        WHERE user_id = ?
        LIMIT 1
        `,
        [Number(bid.user_id)],
      );
      const accountType = String(accounts[0]?.account_type || "individual").toLowerCase();
      if (accountType === "individual") {
        await deductDeposit(
          conn,
          Number(bid.user_id),
          repairAmount,
          "repair",
          Number(bid.bid_id),
          `Repair fee from repair-management for ${bid.title || `bid#${bid.bid_id}`}`,
        );
      } else {
        await deductLimit(
          conn,
          Number(bid.user_id),
          repairAmount,
          "repair",
          Number(bid.bid_id),
          `Repair fee from repair-management for ${bid.title || `bid#${bid.bid_id}`}`,
        );
      }
    }

    await updateBidRepairInfo(conn, bid.bid_type, bid.bid_id, {
      setRequestedAt: isFirstCharge,
      repairAmount,
      repairDetails: row.repair_note || bid.repair_details || null,
    });

    await conn.commit();

    let decisionSheetSync = null;
    if (["INTERNAL", "EXTERNAL"].includes(String(row.decision_type || "").toUpperCase())) {
      decisionSheetSync = await pushRepairCaseToDecisionSheet({
        conn,
        caseId,
        loginId,
        expectedDecisionType: row.decision_type,
      });
    }

    const settlementDate = toSettlementDate(bid.settlement_date);
    if (settlementDate) {
      createOrUpdateSettlement(Number(bid.user_id), settlementDate).catch((error) => {
        console.error("repair mark-sent settlement update error:", error);
      });
    }

    const overview = await syncRepairDailyOverviewSheetSafe(conn, "mark-sent");

    return res.json({
      ok: true,
      message: "고객 전송완료 처리되었습니다. 고객응답대기로 이동했습니다.",
      result: {
        caseId,
        caseState: REPAIR_CASE_STATES.PROPOSED,
        decisionSheetSync,
        chargedAmount: repairAmount,
        chargedNow: isFirstCharge && repairAmount > 0,
        overviewSynced: !!overview.ok,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair mark-sent error:", error);
    return res.status(500).json({ ok: false, message: "전송완료 처리 실패" });
  } finally {
    conn.release();
  }
}

async function rejectCase(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const caseId = Number(req.params?.id);
    if (!caseId) {
      return res.status(400).json({ ok: false, message: "case id가 필요합니다." });
    }
    const loginId = String(req.session?.user?.login_id || "admin");

    const [beforeRows] = await conn.query(
      `
      SELECT
        rc.id,
        rc.decision_type,
        rc.vendor_name,
        i.internal_barcode,
        i.external_barcode
      FROM wms_repair_cases rc
      INNER JOIN wms_items i
        ON i.id = rc.item_id
      WHERE rc.id = ?
      LIMIT 1
      `,
      [caseId],
    );
    const before = beforeRows[0] || null;
    if (!before) {
      return res.status(404).json({ ok: false, message: "수선건을 찾을 수 없습니다." });
    }

    const [result] = await conn.query(
      `
      UPDATE wms_repair_cases
      SET case_state = ?,
          rejected_at = NOW(),
          updated_by = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [REPAIR_CASE_STATES.REJECTED, loginId, caseId],
    );
    if (!result.affectedRows) {
      return res.status(404).json({ ok: false, message: "수선건을 찾을 수 없습니다." });
    }

    let sheetCleanup = null;
    if (["INTERNAL", "EXTERNAL"].includes(String(before.decision_type || "").toUpperCase())) {
      sheetCleanup = await removeRepairCaseFromVendorSheets({
        conn,
        decisionType: before.decision_type,
        vendorName: before.vendor_name,
        barcode: String(before.internal_barcode || before.external_barcode || "").trim(),
      });
    }

    const overview = await syncRepairDailyOverviewSheetSafe(conn, "reject-case");
    res.json({
      ok: true,
      message: sheetCleanup?.ok
        ? `수선 제안을 거절 처리했습니다. (시트 행 ${sheetCleanup.removed || 0}건 삭제)`
        : "수선 제안을 거절 처리했습니다.",
      result: {
        caseId,
        sheetCleanup,
        overviewSynced: !!overview.ok,
      },
    });
  } catch (error) {
    console.error("repair reject error:", error);
    res.status(500).json({ ok: false, message: "수선 거절 처리 실패" });
  } finally {
    conn.release();
  }
}

async function repairComplete(req, res) {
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
        i.internal_barcode,
        i.external_barcode,
        i.current_location_code,
        i.current_status,
        i.source_bid_type,
        i.source_bid_id,
        i.source_item_id
      FROM wms_repair_cases rc
      INNER JOIN wms_items i
        ON i.id = rc.item_id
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
    if (row.case_state !== REPAIR_CASE_STATES.ACCEPTED) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "수락된 수선건만 완료 처리할 수 있습니다.",
      });
    }

    const loginId = String(req.session?.user?.login_id || "admin");
    await conn.query(
      `
      UPDATE wms_repair_cases
      SET case_state = ?,
          completed_at = NOW(),
          updated_by = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [REPAIR_CASE_STATES.DONE, loginId, caseId],
    );

    await moveItemToZone({
      conn,
      item: row,
      toZoneCode: "REPAIR_DONE_ZONE",
      actionType: "REPAIR_DONE",
      staffName: loginId,
      note: "수선완료 처리",
    });
    await syncBidStatusByLocation(conn, row, "REPAIR_DONE_ZONE");

    await conn.commit();
    let decisionSheetSync = null;
    if (["INTERNAL", "EXTERNAL"].includes(String(row.decision_type || "").toUpperCase())) {
      decisionSheetSync = await pushRepairCaseToDecisionSheet({
        conn,
        caseId,
        loginId,
        expectedDecisionType: row.decision_type,
      });
    }
    const overview = await syncRepairDailyOverviewSheetSafe(conn, "repair-complete");
    res.json({
      ok: true,
      message: decisionSheetSync?.ok
        ? "수선완료 처리되었습니다. (업체 시트 완료탭 반영)"
        : "수선완료 처리되었습니다.",
      result: { caseId, decisionSheetSync, overviewSynced: !!overview.ok },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair done error:", error);
    res.status(500).json({ ok: false, message: "수선완료 처리 실패" });
  } finally {
    conn.release();
  }
}

async function shipCase(req, res) {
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
        i.internal_barcode,
        i.external_barcode,
        i.current_location_code,
        i.current_status,
        i.source_bid_type,
        i.source_bid_id,
        i.source_item_id
      FROM wms_repair_cases rc
      INNER JOIN wms_items i
        ON i.id = rc.item_id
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
    if (
      ![
        REPAIR_CASE_STATES.ACCEPTED,
        REPAIR_CASE_STATES.DONE,
        REPAIR_CASE_STATES.REJECTED,
      ].includes(row.case_state)
    ) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "진행중/완료/거절 수선건만 출고완료 처리할 수 있습니다.",
      });
    }

    const loginId = String(req.session?.user?.login_id || "admin");
    await conn.query(
      `
      UPDATE wms_repair_cases
      SET case_state = ?,
          updated_by = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [REPAIR_CASE_STATES.DONE, loginId, caseId],
    );

    await moveItemToZone({
      conn,
      item: row,
      toZoneCode: "OUTBOUND_ZONE",
      actionType: "SHIP_OUTBOUND_DONE",
      staffName: loginId,
      note: "출고완료 처리",
    });
    await syncBidStatusByLocation(conn, row, "OUTBOUND_ZONE");

    await conn.commit();
    let decisionSheetSync = null;
    if (row.case_state && caseId) {
      const [decisionRows] = await conn.query(
        `
        SELECT decision_type
        FROM wms_repair_cases
        WHERE id = ?
        LIMIT 1
        `,
        [caseId],
      );
      const decisionType = String(decisionRows?.[0]?.decision_type || "").trim().toUpperCase();
      if (["INTERNAL", "EXTERNAL"].includes(decisionType)) {
        decisionSheetSync = await pushRepairCaseToDecisionSheet({
          conn,
          caseId,
          loginId,
          expectedDecisionType: decisionType,
        });
      }
    }
    const overview = await syncRepairDailyOverviewSheetSafe(conn, "ship-case");
    res.json({
      ok: true,
      message: "출고완료 처리되었습니다.",
      result: { caseId, decisionSheetSync, overviewSynced: !!overview.ok },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair ship error:", error);
    res.status(500).json({ ok: false, message: "출고완료 처리 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  acceptCase,
  markSent,
  rejectCase,
  repairComplete,
  shipCase,
};
