const { pool, ensureRepairTables } = require("../db");
const repairConstants = require("../constants");
const overviewSync = require("../overviewSync");
const sheetSettingsStore = require("../sheetSettingsStore");

const { SHEET_SETTING_KEYS } = repairConstants;
const {
  normalizeSheetSettingKey,
  getRepairSheetSetting,
  upsertRepairSheetSetting,
} = sheetSettingsStore;
const { syncRepairDailyOverviewSheet, syncRepairCompletedHistorySheet } = overviewSync;

async function getSheetSettings(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const [main, completed] = await Promise.all([
      getRepairSheetSetting(conn, SHEET_SETTING_KEYS.MAIN_OVERVIEW),
      getRepairSheetSetting(conn, SHEET_SETTING_KEYS.COMPLETED_HISTORY),
    ]);
    res.json({
      ok: true,
      settings: {
        mainOverview: main,
        completedHistory: completed,
      },
    });
  } catch (error) {
    console.error("repair sheet-settings get error:", error);
    res.status(500).json({ ok: false, message: "시트 설정 조회 실패" });
  } finally {
    conn.release();
  }
}

async function updateSheetSetting(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const normalizedKey = normalizeSheetSettingKey(req.params?.key);
    if (!normalizedKey) {
      return res.status(400).json({ ok: false, message: "유효하지 않은 시트 설정 키입니다." });
    }
    const sheetUrl = String(req.body?.sheetUrl || req.body?.sheet_url || "").trim();
    const loginId = String(req.session?.user?.login_id || "admin");
    const saved = await upsertRepairSheetSetting(conn, normalizedKey, sheetUrl, loginId);
    if (!saved.ok) {
      return res.status(400).json({ ok: false, message: saved.error || "시트 설정 저장 실패" });
    }
    res.json({
      ok: true,
      message: "시트 설정이 저장되었습니다.",
      setting: saved,
    });
  } catch (error) {
    console.error("repair sheet-settings put error:", error);
    res.status(500).json({ ok: false, message: "시트 설정 저장 실패" });
  } finally {
    conn.release();
  }
}

async function syncMainOverview(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const result = await syncRepairDailyOverviewSheet(conn);
    if (!result?.ok && !result?.skipped) {
      return res.status(500).json({ ok: false, message: result?.reason || "전체현황 동기화 실패" });
    }
    res.json({
      ok: true,
      message: result?.skipped ? `전체현황 동기화 건너뜀: ${result.reason}` : "전체현황 동기화 완료",
      result,
    });
  } catch (error) {
    console.error("repair sync-main-overview error:", error);
    res.status(500).json({ ok: false, message: "전체현황 동기화 실패" });
  } finally {
    conn.release();
  }
}

async function syncCompletedHistory(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const result = await syncRepairCompletedHistorySheet(conn);
    if (!result?.ok && !result?.skipped) {
      return res.status(500).json({ ok: false, message: result?.reason || "완료내역 동기화 실패" });
    }
    res.json({
      ok: true,
      message: result?.skipped ? `완료내역 동기화 건너뜀: ${result.reason}` : "완료내역 동기화 완료",
      result,
    });
  } catch (error) {
    console.error("repair sync-completed-history error:", error);
    res.status(500).json({ ok: false, message: "완료내역 동기화 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  getSheetSettings,
  updateSheetSetting,
  syncMainOverview,
  syncCompletedHistory,
};

