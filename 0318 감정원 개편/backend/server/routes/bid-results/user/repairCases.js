const express = require("express");
const router = express.Router();

const { pool } = require("./shared");
const { ensureRepairTables } = require("../../../services/repair/db");
const repairConstants = require("../../../services/repair/constants");
const overviewSync = require("../../../services/repair/overviewSync");
const workflow = require("../../../services/repair/workflow");
const vendorSheetSync = require("../../../services/repair/vendorSheetSync");
const { createOrUpdateSettlement } = require("../../../utils/settlement");

const { REPAIR_CASE_STATES } = repairConstants;
const { syncRepairDailyOverviewSheetSafe } = overviewSync;
const { zoneAndStatusByDecision, moveItemToZone, syncBidStatusByLocation } = workflow;
const { pushRepairCaseToDecisionSheet, removeRepairCaseFromVendorSheets } = vendorSheetSync;

function toSettlementDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function normalizeBidType(input) {
  const t = String(input || "").trim().toLowerCase();
  if (["live", "direct", "instant"].includes(t)) return t;
  return "";
}

async function fetchBidContextForUser(conn, bidType, bidId, userId, options = {}) {
  const { forUpdate = false } = options;
  const lockSql = forUpdate ? "FOR UPDATE" : "";

  if (bidType === "live") {
    const [rows] = await conn.query(
      `
      SELECT
        l.id AS bid_id,
        'live' AS bid_type,
        l.user_id,
        l.status,
        l.repair_requested_at,
        l.repair_fee,
        l.repair_details,
        l.item_id AS source_item_id,
        i.id AS wms_item_id,
        ci.title,
        ci.scheduled_date AS settlement_date,
        i.current_location_code,
        i.current_status
      FROM live_bids l
      LEFT JOIN wms_items i
        ON i.source_bid_type = 'live'
       AND i.source_bid_id = l.id
      LEFT JOIN crawled_items ci
        ON ci.item_id = l.item_id
      WHERE l.id = ?
        AND l.user_id = ?
        AND l.status = 'completed'
      LIMIT 1
      ${lockSql}
      `,
      [Number(bidId), Number(userId)],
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
        d.status,
        d.repair_requested_at,
        d.repair_fee,
        d.repair_details,
        d.item_id AS source_item_id,
        i.id AS wms_item_id,
        ci.title,
        ci.scheduled_date AS settlement_date,
        i.current_location_code,
        i.current_status
      FROM direct_bids d
      LEFT JOIN wms_items i
        ON i.source_bid_type = 'direct'
       AND i.source_bid_id = d.id
      LEFT JOIN crawled_items ci
        ON ci.item_id = d.item_id
      WHERE d.id = ?
        AND d.user_id = ?
        AND d.status = 'completed'
      LIMIT 1
      ${lockSql}
      `,
      [Number(bidId), Number(userId)],
    );
    return rows[0] || null;
  }

  const [rows] = await conn.query(
    `
    SELECT
      p.id AS bid_id,
      'instant' AS bid_type,
      p.user_id,
      p.status,
      p.repair_requested_at,
      p.repair_fee,
      p.repair_details,
      p.item_id AS source_item_id,
      i.id AS wms_item_id,
      ci.title,
      p.completed_at AS settlement_date,
      i.current_location_code,
      i.current_status
    FROM instant_purchases p
    LEFT JOIN wms_items i
      ON i.source_bid_type = 'instant'
     AND i.source_bid_id = p.id
    LEFT JOIN crawled_items ci
      ON ci.item_id = p.item_id
    WHERE p.id = ?
      AND p.user_id = ?
      AND p.status = 'completed'
    LIMIT 1
    ${lockSql}
    `,
    [Number(bidId), Number(userId)],
  );
  return rows[0] || null;
}

router.post("/:bidType/:id/request-repair-case", async (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ message: "로그인이 필요합니다." });
  }

  const bidType = normalizeBidType(req.params.bidType);
  const bidId = Number(req.params.id);
  const userId = Number(req.session.user.id);
  const repairRequestNote = String(req.body?.repairRequestNote || "").trim();

  if (!bidType || !bidId) {
    return res.status(400).json({ message: "유효하지 않은 요청입니다." });
  }

  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);

    const bid = await fetchBidContextForUser(conn, bidType, bidId, userId, {
      forUpdate: false,
    });
    if (!bid) {
      return res.status(404).json({
        message: "낙찰 완료된 상품을 찾을 수 없습니다.",
      });
    }

    if (!bid.wms_item_id) {
      return res.status(400).json({
        message: "아직 수선관리 대상 상품으로 연동되지 않았습니다. 관리자에게 문의해주세요.",
      });
    }

    await conn.beginTransaction();

    const [caseRows] = await conn.query(
      `
      SELECT id, case_state, decision_type, repair_amount, proposal_text, proposed_at, repair_requested
      FROM wms_repair_cases
      WHERE item_id = ?
      LIMIT 1
      FOR UPDATE
      `,
      [Number(bid.wms_item_id)],
    );

    let repairCase = caseRows[0] || null;
    if (!repairCase) {
      const loginId = `user:${userId}`;
      const [insertResult] = await conn.query(
        `
        INSERT INTO wms_repair_cases (
          item_id,
          case_state,
          repair_requested,
          note,
          repair_note,
          created_by,
          updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        [
          Number(bid.wms_item_id),
          REPAIR_CASE_STATES.PRE_ARRIVAL,
          1,
          repairRequestNote || null,
          repairRequestNote || null,
          loginId,
          loginId,
        ],
      );

      const [createdRows] = await conn.query(
        `
        SELECT id, case_state, decision_type, repair_amount, proposal_text, proposed_at, repair_requested
        FROM wms_repair_cases
        WHERE id = ?
        LIMIT 1
        `,
        [Number(insertResult.insertId)],
      );
      repairCase = createdRows[0] || null;
    } else {
      // 이미 접수된 건이라면 사용자 요청 메모만 최신화
      await conn.query(
        `
        UPDATE wms_repair_cases
        SET note = ?,
            case_state = CASE
              WHEN UPPER(TRIM(COALESCE(case_state, ''))) IN ('PRE_ARRIVAL', 'ARRIVED') THEN ?
              ELSE case_state
            END,
            repair_requested = 1,
            updated_by = ?,
            updated_at = NOW()
        WHERE id = ?
        `,
        [
          repairRequestNote || null,
          REPAIR_CASE_STATES.PRE_ARRIVAL,
          `user:${userId}`,
          Number(repairCase.id),
        ],
      );
    }

    await conn.commit();

    const overview = await syncRepairDailyOverviewSheetSafe(
      conn,
      "user-request-repair-case",
    );

    res.status(201).json({
      message: "수선 신청이 접수되었습니다.",
      repairCase: {
        id: Number(repairCase?.id || 0),
        caseState: repairCase?.case_state || REPAIR_CASE_STATES.PRE_ARRIVAL,
        decisionType: repairCase?.decision_type || null,
        repairAmount: Number(repairCase?.repair_amount || 0),
        proposalText: repairCase?.proposal_text || null,
        proposedAt: repairCase?.proposed_at || null,
      },
      overviewSynced: !!overview?.ok,
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("request repair case error:", error);
    res.status(500).json({ message: "수선 신청 처리 중 오류가 발생했습니다." });
  } finally {
    conn.release();
  }
});

router.post("/repair-cases/:id/respond", async (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ message: "로그인이 필요합니다." });
  }

  const caseId = Number(req.params.id);
  const userId = Number(req.session.user.id);
  const action = String(req.body?.action || "").trim().toLowerCase();

  if (!caseId || !["accept", "reject"].includes(action)) {
    return res.status(400).json({ message: "유효하지 않은 요청입니다." });
  }

  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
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
        rc.proposal_text,
        rc.proposed_at,
        i.internal_barcode,
        i.external_barcode,
        i.current_location_code,
        i.current_status,
        i.source_bid_type,
        i.source_bid_id,
        i.source_item_id,
        CASE
          WHEN i.source_bid_type = 'instant' THEN p.completed_at
          ELSE ci.scheduled_date
        END AS settlement_date,
        d.user_id AS direct_user_id,
        l.user_id AS live_user_id,
        p.user_id AS instant_user_id
      FROM wms_repair_cases rc
      INNER JOIN wms_items i
        ON i.id = rc.item_id
      LEFT JOIN direct_bids d
        ON i.source_bid_type = 'direct'
       AND i.source_bid_id = d.id
      LEFT JOIN live_bids l
        ON i.source_bid_type = 'live'
       AND i.source_bid_id = l.id
      LEFT JOIN instant_purchases p
        ON i.source_bid_type = 'instant'
       AND i.source_bid_id = p.id
      LEFT JOIN crawled_items ci
        ON CONVERT(ci.item_id USING utf8mb4) COLLATE utf8mb4_unicode_ci
         = CONVERT(i.source_item_id USING utf8mb4) COLLATE utf8mb4_unicode_ci
      WHERE rc.id = ?
      LIMIT 1
      FOR UPDATE
      `,
      [caseId],
    );

    const row = rows[0] || null;
    if (!row) {
      await conn.rollback();
      return res.status(404).json({ message: "수선 견적을 찾을 수 없습니다." });
    }

    const ownerId = Number(row.direct_user_id || row.live_user_id || row.instant_user_id || 0);
    if (!ownerId || ownerId !== userId) {
      await conn.rollback();
      return res.status(403).json({ message: "본인 건만 처리할 수 있습니다." });
    }

    if (String(row.case_state || "").toUpperCase() !== REPAIR_CASE_STATES.PROPOSED) {
      await conn.rollback();
      return res.status(400).json({
        message: "고객응답대기 상태에서만 처리할 수 있습니다.",
      });
    }

    const loginId = `user:${userId}`;

    if (action === "accept") {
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

      const { zoneCode, actionType } = zoneAndStatusByDecision(row.decision_type);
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
    } else {
      await conn.query(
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
    }

    await conn.commit();

    if (action === "reject") {
      const settlementDate = toSettlementDate(row.settlement_date);
      if (ownerId && settlementDate) {
        try {
          await createOrUpdateSettlement(ownerId, settlementDate);
        } catch (settlementError) {
          console.error("repair reject settlement recalc error:", settlementError);
        }
      }
    }

    let sheetResult = null;
    if (action === "accept") {
      const normalizedDecision = String(row.decision_type || "").toUpperCase();
      if (["INTERNAL", "EXTERNAL"].includes(normalizedDecision)) {
        sheetResult = await pushRepairCaseToDecisionSheet({
          conn,
          caseId,
          loginId,
          expectedDecisionType: row.decision_type,
        });
      }
    } else {
      const normalizedDecision = String(row.decision_type || "").toUpperCase();
      if (["INTERNAL", "EXTERNAL"].includes(normalizedDecision)) {
        sheetResult = await removeRepairCaseFromVendorSheets({
          conn,
          decisionType: row.decision_type,
          vendorName: row.vendor_name,
          barcode: String(row.internal_barcode || row.external_barcode || "").trim(),
        });
      }
    }

    const overview = await syncRepairDailyOverviewSheetSafe(
      conn,
      action === "accept" ? "user-accept-repair" : "user-reject-repair",
    );

    res.json({
      message:
        action === "accept"
          ? "수선 견적을 수락했습니다."
          : "수선 견적을 거절했습니다.",
      result: {
        caseId,
        caseState: action === "accept" ? REPAIR_CASE_STATES.ACCEPTED : REPAIR_CASE_STATES.REJECTED,
        sheetResult,
        overviewSynced: !!overview?.ok,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair case respond error:", error);
    res.status(500).json({ message: "수선 응답 처리 중 오류가 발생했습니다." });
  } finally {
    conn.release();
  }
});

module.exports = router;
