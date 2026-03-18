const { pool, ensureRepairTables } = require("../db");
const repairConstants = require("../constants");
const repairItems = require("../items");
const repairUtils = require("../utils");
const overviewSync = require("../overviewSync");
const vendorSheetSync = require("../vendorSheetSync");
const repairVendorsRepo = require("../../../repositories/repair/vendors");

const { INTERNAL_VENDOR_NAME, REPAIR_CASE_STATES } = repairConstants;
const { fetchRepairItemWithMeta } = repairItems;
const { toAmount, buildProposalText } = repairUtils;
const { syncRepairDailyOverviewSheetSafe } = overviewSync;
const { pushRepairCaseToDecisionSheet } = vendorSheetSync;

async function upsertCase(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);

    const itemId = Number(req.body?.itemId);
    const decisionType = String(req.body?.decisionType || "")
      .trim()
      .toUpperCase();
    const vendorNameInput = String(req.body?.vendorName || "").trim();
    const repairNote = String(req.body?.repairNote || "").trim();
    const repairEta = String(req.body?.repairEta || "").trim();
    const internalNote = String(req.body?.internalNote || "").trim();
    const repairAmount = toAmount(req.body?.repairAmount);
    const caseStateInput = String(req.body?.caseState || "").trim().toUpperCase();
    const action = String(req.body?.action || "").trim().toLowerCase();
    const proposeRequested =
      action === "propose" ||
      caseStateInput === REPAIR_CASE_STATES.PROPOSED ||
      req.body?.isProposal === true;

    if (!itemId) {
      return res.status(400).json({ ok: false, message: "itemId가 필요합니다." });
    }
    if (!["INTERNAL", "EXTERNAL", "NONE"].includes(decisionType)) {
      return res.status(400).json({
        ok: false,
        message: "수선 구분은 INTERNAL/EXTERNAL/NONE만 가능합니다.",
      });
    }
    if (proposeRequested && decisionType === "NONE") {
      return res.status(400).json({
        ok: false,
        message: "무수선(NONE) 건은 제안등록할 수 없습니다.",
      });
    }
    if (decisionType === "EXTERNAL" && !vendorNameInput) {
      return res
        .status(400)
        .json({ ok: false, message: "외부수선은 외주업체 선택이 필요합니다." });
    }
    if ((decisionType === "INTERNAL" || proposeRequested) && repairAmount === null) {
      return res.status(400).json({
        ok: false,
        message: "견적금액을 입력하세요.",
      });
    }

    await conn.beginTransaction();

    const item = await fetchRepairItemWithMeta(conn, itemId);
    if (!item) {
      await conn.rollback();
      return res.status(404).json({ ok: false, message: "물건을 찾을 수 없습니다." });
    }

    const [existingRows] = await conn.query(
      `
      SELECT id, case_state
      FROM wms_repair_cases
      WHERE item_id = ?
      LIMIT 1
      FOR UPDATE
      `,
      [itemId],
    );
    const existing = existingRows[0] || null;
    if (
      existing &&
      [REPAIR_CASE_STATES.ACCEPTED, REPAIR_CASE_STATES.DONE].includes(existing.case_state)
    ) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "이미 진행중/완료된 수선건은 국내도착 단계에서 수정할 수 없습니다.",
      });
    }

    const vendorName =
      decisionType === "EXTERNAL"
        ? vendorNameInput
        : decisionType === "NONE"
          ? "무수선"
          : INTERNAL_VENDOR_NAME;
    if (["EXTERNAL", "INTERNAL"].includes(decisionType)) {
      await repairVendorsRepo.ensureRepairVendorActive(conn, vendorName);
    }

    const proposalText =
      decisionType === "NONE"
        ? null
        : buildProposalText({
            companyName: item.company_name || item.member_name,
            productTitle: item.product_title,
            barcode: item.internal_barcode || item.external_barcode,
            repairNote,
            repairAmount,
            repairEta,
            vendorName,
            scheduledAt: item.scheduled_at,
          });

    const loginId = String(req.session?.user?.login_id || "admin");
    let nextCaseState = REPAIR_CASE_STATES.DRAFT;
    if (proposeRequested) {
      nextCaseState = REPAIR_CASE_STATES.PROPOSED;
    } else if (decisionType === "INTERNAL") {
      nextCaseState = REPAIR_CASE_STATES.READY_TO_SEND;
    } else if (decisionType === "EXTERNAL") {
      nextCaseState = REPAIR_CASE_STATES.DRAFT;
    }

    let caseId = existing?.id || null;
    if (!existing) {
      const [insertResult] = await conn.query(
        `
        INSERT INTO wms_repair_cases (
          item_id,
          case_state,
          repair_requested,
          decision_type,
          vendor_name,
          repair_note,
          repair_amount,
          repair_eta,
          proposal_text,
          internal_note,
          proposed_at,
          created_by,
          updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          itemId,
          nextCaseState,
          1,
          decisionType,
          vendorName,
          repairNote || null,
          repairAmount,
          repairEta || null,
          proposalText,
          internalNote || null,
          proposeRequested ? new Date() : null,
          loginId,
          loginId,
        ],
      );
      caseId = Number(insertResult.insertId);
    } else {
      await conn.query(
        `
        UPDATE wms_repair_cases
        SET case_state = ?,
            repair_requested = 1,
            decision_type = ?,
            vendor_name = ?,
            repair_note = ?,
            repair_amount = ?,
            repair_eta = ?,
            proposal_text = ?,
            internal_note = ?,
            proposed_at = CASE WHEN ? = 'PROPOSED' THEN NOW() ELSE proposed_at END,
            rejected_at = CASE WHEN ? = 'PROPOSED' THEN NULL ELSE rejected_at END,
            updated_by = ?,
            updated_at = NOW()
        WHERE id = ?
        `,
        [
          nextCaseState,
          decisionType,
          vendorName,
          repairNote || null,
          repairAmount,
          repairEta || null,
          proposalText,
          internalNote || null,
          nextCaseState,
          nextCaseState,
          loginId,
          existing.id,
        ],
      );
      caseId = Number(existing.id);
    }

    await conn.commit();

    let autoSheet = null;
    if (["EXTERNAL", "INTERNAL"].includes(decisionType) && !proposeRequested) {
      try {
        const pushed = await pushRepairCaseToDecisionSheet({
          conn,
          caseId,
          loginId,
          expectedDecisionType: decisionType,
        });
        if (!pushed.ok) {
          autoSheet = { ok: false, reason: pushed.error, type: decisionType };
        } else {
          if (decisionType === "EXTERNAL") {
            await conn.query(
              `
              UPDATE wms_repair_cases
              SET external_synced_at = NULL,
                  updated_by = ?,
                  updated_at = NOW()
              WHERE id = ?
              `,
              [loginId, caseId],
            );
          }
          autoSheet = { ok: true, created: !!pushed.created, type: decisionType };
        }
      } catch (error) {
        autoSheet = {
          ok: false,
          reason: error?.message || "알 수 없는 오류",
          type: decisionType,
        };
      }
    }
    const overview = await syncRepairDailyOverviewSheetSafe(conn, "save-case");

    const baseMessage = proposeRequested
      ? "고객응답대기 단계로 이동했습니다."
      : decisionType === "EXTERNAL"
        ? "외부 수선 정보가 저장되었습니다. (시트전송완료/견적대기)"
        : "내부 수선 정보가 저장되었습니다. (견적완료/고객전송대기)";
    let message =
      autoSheet === null
        ? baseMessage
        : autoSheet.ok
          ? `${baseMessage} (${autoSheet.type === "INTERNAL" ? "내부" : "외부"} 수선 시트 전송 완료)`
          : `${baseMessage} (${autoSheet.type === "INTERNAL" ? "내부" : "외부"} 수선 시트 전송 실패: ${autoSheet.reason})`;
    if (!overview.ok && !overview.skipped) {
      message += ` (메인시트 갱신 경고: ${overview.reason})`;
    }

    res.json({
      ok: true,
      message,
      result: {
        caseId,
        itemId,
        caseState: nextCaseState,
        decisionType,
        vendorName,
        proposalText,
        autoSheet,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair save error:", error);
    res.status(500).json({ ok: false, message: "수선제안 저장 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  upsertCase,
};
