const { pool, ensureRepairTables } = require("../db");
const repairConstants = require("../constants");
const repairItems = require("../items");
const repairUtils = require("../utils");
const stageUtils = require("../stages");
const overviewSync = require("../overviewSync");
const workflow = require("../workflow");
const vendorSheetSync = require("../vendorSheetSync");
const repairItemsRepo = require("../../../repositories/repair/items");
const repairCasesRepo = require("../../../repositories/repair/cases");
const repairVendorsRepo = require("../../../repositories/repair/vendors");

const { INTERNAL_VENDOR_NAME, REPAIR_CASE_STATES, REPAIR_STAGE_CODES } = repairConstants;
const { fetchRepairItemWithMeta } = repairItems;
const { toAmount, buildProposalText } = repairUtils;
const { normalizeLocationCode, normalizeRepairStage, deriveRepairStage } = stageUtils;
const { syncRepairDailyOverviewSheetSafe } = overviewSync;
const { statusByZone, moveItemToZone, syncBidStatusByLocation } = workflow;
const { removeRepairCaseFromDecisionSheet, pushRepairCaseToDecisionSheet } = vendorSheetSync;

async function setItemStage(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const itemId = Number(req.params?.itemId);
    const targetStage = normalizeRepairStage(req.body?.stage);
    if (!itemId) {
      return res.status(400).json({ ok: false, message: "item id가 필요합니다." });
    }
    if (!targetStage) {
      return res.status(400).json({ ok: false, message: "유효한 단계값이 필요합니다." });
    }

    const stageLabelMap = {
      [REPAIR_STAGE_CODES.DOMESTIC]: "1) 국내도착(분기/견적등록)",
      [REPAIR_STAGE_CODES.EXTERNAL_WAITING]: "2) 시트전송완료 / 견적대기(외부)",
      [REPAIR_STAGE_CODES.READY_TO_SEND]: "3) 견적완료 / 고객전송대기",
      [REPAIR_STAGE_CODES.PROPOSED]: "4) 고객응답대기(PROPOSED)",
      [REPAIR_STAGE_CODES.IN_PROGRESS]: "5) 진행중(내부/외부 수선중)",
      [REPAIR_STAGE_CODES.DONE]: "6) 수선완료존",
      [REPAIR_STAGE_CODES.NO_REPAIR_SHIP_READY]: "7) 수선없이 출고대기",
    };

    await conn.beginTransaction();
    const item = await repairItemsRepo.getItemByIdForUpdate(conn, itemId);
    if (!item) {
      await conn.rollback();
      return res.status(404).json({ ok: false, message: "물건을 찾을 수 없습니다." });
    }

    const existingCase = await repairCasesRepo.getRepairCaseByItemIdForUpdate(conn, itemId);
    const currentStage = deriveRepairStage(
      existingCase?.case_state,
      existingCase?.decision_type,
      item.current_location_code,
    );
    const loginId = String(req.session?.user?.login_id || "admin");
    const previousDecisionType = String(existingCase?.decision_type || "")
      .trim()
      .toUpperCase();
    const previousVendorName = String(existingCase?.vendor_name || "").trim();
    const previousBarcode = String(item.internal_barcode || item.external_barcode || "").trim();

    let stageCaseId = null;
    let targetCaseState = null;
    let targetDecisionType =
      String(existingCase?.decision_type || "").trim().toUpperCase() || "INTERNAL";
    let targetVendorName = String(existingCase?.vendor_name || "").trim();
    let targetZoneCode = "DOMESTIC_ARRIVAL_ZONE";

    switch (targetStage) {
      case REPAIR_STAGE_CODES.DOMESTIC:
        targetCaseState = existingCase ? REPAIR_CASE_STATES.ARRIVED : null;
        targetDecisionType = "";
        targetVendorName = "";
        targetZoneCode = "DOMESTIC_ARRIVAL_ZONE";
        break;
      case REPAIR_STAGE_CODES.EXTERNAL_WAITING:
        targetCaseState = REPAIR_CASE_STATES.DRAFT;
        targetDecisionType = "EXTERNAL";
        targetZoneCode = "DOMESTIC_ARRIVAL_ZONE";
        break;
      case REPAIR_STAGE_CODES.READY_TO_SEND:
        targetCaseState = REPAIR_CASE_STATES.READY_TO_SEND;
        targetDecisionType = targetDecisionType === "EXTERNAL" ? "EXTERNAL" : "INTERNAL";
        targetZoneCode = "DOMESTIC_ARRIVAL_ZONE";
        break;
      case REPAIR_STAGE_CODES.PROPOSED:
        targetCaseState = REPAIR_CASE_STATES.PROPOSED;
        targetDecisionType = targetDecisionType === "EXTERNAL" ? "EXTERNAL" : "INTERNAL";
        targetZoneCode = "DOMESTIC_ARRIVAL_ZONE";
        break;
      case REPAIR_STAGE_CODES.IN_PROGRESS:
        targetCaseState = REPAIR_CASE_STATES.ACCEPTED;
        targetDecisionType = targetDecisionType === "EXTERNAL" ? "EXTERNAL" : "INTERNAL";
        targetZoneCode = targetDecisionType === "EXTERNAL" ? "EXTERNAL_REPAIR_ZONE" : "INTERNAL_REPAIR_ZONE";
        break;
      case REPAIR_STAGE_CODES.DONE:
        targetCaseState = REPAIR_CASE_STATES.DONE;
        targetDecisionType =
          targetDecisionType === "EXTERNAL"
            ? "EXTERNAL"
            : targetDecisionType === "NONE"
              ? "NONE"
              : "INTERNAL";
        targetZoneCode = "REPAIR_DONE_ZONE";
        break;
      case REPAIR_STAGE_CODES.NO_REPAIR_SHIP_READY:
        targetCaseState = REPAIR_CASE_STATES.REJECTED;
        targetDecisionType = "NONE";
        targetVendorName = "무수선";
        targetZoneCode = "REPAIR_DONE_ZONE";
        break;
      default:
        await conn.rollback();
        return res.status(400).json({ ok: false, message: "지원하지 않는 단계입니다." });
    }

    if (targetDecisionType === "EXTERNAL") {
      if (!targetVendorName || targetVendorName === INTERNAL_VENDOR_NAME) {
        targetVendorName = "업체미지정";
      }
    } else if (targetDecisionType === "NONE") {
      targetVendorName = "무수선";
    } else {
      targetVendorName = INTERNAL_VENDOR_NAME;
    }

    if (
      ["EXTERNAL", "INTERNAL"].includes(targetDecisionType) &&
      targetVendorName &&
      targetVendorName !== "업체미지정"
    ) {
      await repairVendorsRepo.ensureRepairVendorActive(conn, targetVendorName);
    }

    if (targetCaseState) {
      const itemMeta = await fetchRepairItemWithMeta(conn, itemId);
      const proposalText =
        targetDecisionType === "NONE"
          ? null
          : buildProposalText({
              companyName: itemMeta?.company_name || itemMeta?.member_name,
              productTitle: itemMeta?.product_title,
              barcode: itemMeta?.internal_barcode || itemMeta?.external_barcode,
              repairNote: String(existingCase?.repair_note || "").trim() || "수선 내용 미입력",
              repairAmount: toAmount(existingCase?.repair_amount),
              repairEta: String(existingCase?.repair_eta || "").trim(),
              vendorName: targetVendorName,
              scheduledAt: itemMeta?.scheduled_at,
            });

      if (!existingCase) {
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
            accepted_at,
            rejected_at,
            completed_at,
            created_by,
            updated_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            itemId,
            targetCaseState,
            1,
            targetDecisionType,
            targetVendorName || null,
            String(existingCase?.repair_note || "").trim() || null,
            toAmount(existingCase?.repair_amount),
            String(existingCase?.repair_eta || "").trim() || null,
            proposalText,
            String(existingCase?.internal_note || "").trim() || null,
            targetCaseState === REPAIR_CASE_STATES.PROPOSED ? new Date() : null,
            targetCaseState === REPAIR_CASE_STATES.ACCEPTED ? new Date() : null,
            targetCaseState === REPAIR_CASE_STATES.REJECTED ? new Date() : null,
            targetCaseState === REPAIR_CASE_STATES.DONE ? new Date() : null,
            loginId,
            loginId,
          ],
        );
        stageCaseId = Number(insertResult.insertId || 0) || null;
      } else {
        if (targetCaseState === REPAIR_CASE_STATES.ARRIVED) {
          await conn.query(
            `
            UPDATE wms_repair_cases
            SET case_state = 'ARRIVED',
                repair_requested = 1,
                decision_type = NULL,
                vendor_name = NULL,
                repair_note = NULL,
                repair_amount = NULL,
                repair_eta = NULL,
                repair_images = NULL,
                proposal_text = NULL,
                internal_note = NULL,
                proposed_at = NULL,
                accepted_at = NULL,
                rejected_at = NULL,
                completed_at = NULL,
                external_sent_at = NULL,
                external_synced_at = NULL,
                internal_sent_at = NULL,
                internal_synced_at = NULL,
                updated_by = ?,
                updated_at = NOW()
            WHERE id = ?
            `,
            [loginId, existingCase.id],
          );
        } else {
          await conn.query(
            `
            UPDATE wms_repair_cases
            SET case_state = ?,
                repair_requested = 1,
                decision_type = ?,
                vendor_name = ?,
                proposal_text = ?,
                proposed_at = CASE
                  WHEN ? = 'PROPOSED' THEN NOW()
                  ELSE proposed_at
                END,
                accepted_at = CASE
                  WHEN ? = 'ACCEPTED' THEN NOW()
                  ELSE accepted_at
                END,
                rejected_at = CASE
                  WHEN ? = 'PROPOSED' THEN NULL
                  WHEN ? = 'REJECTED' THEN NOW()
                  ELSE rejected_at
                END,
                completed_at = CASE
                  WHEN ? = 'DONE' THEN NOW()
                  ELSE completed_at
                END,
                updated_by = ?,
                updated_at = NOW()
            WHERE id = ?
            `,
            [
              targetCaseState,
              targetDecisionType,
              targetVendorName || null,
              proposalText,
              targetCaseState,
              targetCaseState,
              targetCaseState,
              targetCaseState,
              targetCaseState,
              loginId,
              existingCase.id,
            ],
          );
        }
        stageCaseId = Number(existingCase.id);
      }
    }

    const normalizedCurrentZone = normalizeLocationCode(item.current_location_code);
    if (
      normalizedCurrentZone !== targetZoneCode ||
      String(item.current_status || "") !== statusByZone(targetZoneCode)
    ) {
      await moveItemToZone({
        conn,
        item,
        toZoneCode: targetZoneCode,
        actionType: "REPAIR_STAGE_MANUAL_CHANGE",
        staffName: loginId,
        note: `수선 단계 수동 변경: ${stageLabelMap[targetStage] || targetStage}`,
      });
    } else {
      await conn.query(
        `
        UPDATE wms_items
        SET current_status = ?,
            updated_at = NOW()
        WHERE id = ?
        `,
        [statusByZone(targetZoneCode), item.id],
      );
    }

    await syncBidStatusByLocation(conn, item, targetZoneCode);
    await conn.commit();
    let domesticSheetCleanup = null;
    if (targetStage === REPAIR_STAGE_CODES.DOMESTIC && ["INTERNAL", "EXTERNAL"].includes(previousDecisionType)) {
      domesticSheetCleanup = await removeRepairCaseFromDecisionSheet({
        conn,
        decisionType: previousDecisionType,
        vendorName: previousVendorName,
        barcode: previousBarcode,
      });
    }
    let decisionSheetSync = null;
    if (
      stageCaseId &&
      targetCaseState &&
      targetStage !== REPAIR_STAGE_CODES.DOMESTIC &&
      ["INTERNAL", "EXTERNAL"].includes(targetDecisionType)
    ) {
      try {
        const pushed = await pushRepairCaseToDecisionSheet({
          conn,
          caseId: stageCaseId,
          loginId,
          expectedDecisionType: targetDecisionType,
        });
        decisionSheetSync = pushed;
      } catch (error) {
        decisionSheetSync = {
          ok: false,
          error: error?.message || "시트 동기화 실패",
        };
      }
    }
    const overview = await syncRepairDailyOverviewSheetSafe(conn, "stage-change");

    return res.json({
      ok: true,
      message: `수선 단계를 ${stageLabelMap[targetStage] || targetStage}(으)로 변경했습니다.${
        targetStage === REPAIR_STAGE_CODES.DOMESTIC && domesticSheetCleanup
          ? domesticSheetCleanup.ok
            ? ` (시트 행 ${domesticSheetCleanup.removed || 0}건 삭제)`
            : ` (시트 삭제 경고: ${domesticSheetCleanup.error})`
          : ""
      }`,
      result: {
        itemId,
        previousStage: currentStage,
        nextStage: targetStage,
        caseState: targetCaseState,
        decisionType: targetDecisionType,
        zoneCode: targetZoneCode,
        caseId: stageCaseId,
        domesticSheetCleanup,
        decisionSheetSync,
        overviewSynced: !!overview.ok,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair stage change error:", error);
    return res.status(500).json({ ok: false, message: "수선 단계 변경 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  setItemStage,
};
