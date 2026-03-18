const { pool, ensureRepairTables } = require("../db");
const repairConstants = require("../constants");
const overviewSync = require("../overviewSync");
const workflow = require("../workflow");
const repairItemsRepo = require("../../../repositories/repair/items");
const repairCasesRepo = require("../../../repositories/repair/cases");

const { REPAIR_CASE_STATES } = repairConstants;
const { syncRepairDailyOverviewSheetSafe } = overviewSync;
const { moveItemToZone, syncBidStatusByLocation } = workflow;

async function noRepairComplete(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const itemId = Number(req.params?.itemId);
    if (!itemId) {
      return res.status(400).json({ ok: false, message: "item id가 필요합니다." });
    }

    await conn.beginTransaction();
    const item = await repairItemsRepo.getItemByIdForUpdate(conn, itemId);
    if (!item) {
      await conn.rollback();
      return res.status(404).json({ ok: false, message: "물건을 찾을 수 없습니다." });
    }
    if (item.current_location_code !== "DOMESTIC_ARRIVAL_ZONE") {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "국내도착 단계에서만 무수선 완료 처리할 수 있습니다.",
      });
    }

    const existing = await repairCasesRepo.getRepairCaseIdAndStateByItemIdForUpdate(conn, itemId);
    if (existing?.case_state === REPAIR_CASE_STATES.ACCEPTED) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "이미 수선 진행중인 건은 무수선 완료로 바꿀 수 없습니다.",
      });
    }

    const loginId = String(req.session?.user?.login_id || "admin");
    let caseId = existing?.id || null;
    if (!existing) {
      const [insertResult] = await conn.query(
        `
        INSERT INTO wms_repair_cases (
          item_id,
          case_state,
          decision_type,
          vendor_name,
          repair_note,
          repair_amount,
          proposal_text,
          completed_at,
          created_by,
          updated_by
        ) VALUES (?, ?, 'NONE', '무수선', ?, 0, NULL, NOW(), ?, ?)
        `,
        [itemId, REPAIR_CASE_STATES.DONE, "무수선 진행", loginId, loginId],
      );
      caseId = Number(insertResult.insertId);
    } else {
      await conn.query(
        `
        UPDATE wms_repair_cases
        SET case_state = ?,
            decision_type = 'NONE',
            vendor_name = '무수선',
            repair_note = ?,
            repair_amount = 0,
            repair_eta = NULL,
            proposal_text = NULL,
            completed_at = NOW(),
            updated_by = ?,
            updated_at = NOW()
        WHERE id = ?
        `,
        [REPAIR_CASE_STATES.DONE, "무수선 진행", loginId, existing.id],
      );
      caseId = Number(existing.id);
    }

    await moveItemToZone({
      conn,
      item,
      toZoneCode: "REPAIR_DONE_ZONE",
      actionType: "REPAIR_SKIP_DONE",
      staffName: loginId,
      note: "무수선 완료 처리",
    });
    await syncBidStatusByLocation(conn, item, "REPAIR_DONE_ZONE");

    await conn.commit();
    const overview = await syncRepairDailyOverviewSheetSafe(conn, "no-repair-complete");
    res.json({
      ok: true,
      message: "무수선 완료 처리되었습니다. 수선완료존으로 이동했습니다.",
      result: { caseId, itemId, overviewSynced: !!overview.ok },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair no-repair error:", error);
    res.status(500).json({ ok: false, message: "무수선 완료 처리 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  noRepairComplete,
};
