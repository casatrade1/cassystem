const repairRepo = require("../../repositories/repairManagementRepository");
const repairConstants = require("./constants");
const repairUtils = require("./utils");

const { SHEET_SETTING_KEYS } = repairConstants;
const { parseGoogleSheetLink } = repairUtils;

function normalizeSheetSettingKey(value) {
  const raw = String(value || "")
    .trim()
    .toUpperCase();
  if (raw === "MAIN" || raw === SHEET_SETTING_KEYS.MAIN_OVERVIEW) {
    return SHEET_SETTING_KEYS.MAIN_OVERVIEW;
  }
  if (raw === "COMPLETED" || raw === SHEET_SETTING_KEYS.COMPLETED_HISTORY) {
    return SHEET_SETTING_KEYS.COMPLETED_HISTORY;
  }
  return "";
}

async function getRepairSheetSetting(conn, settingKey) {
  const safeKey = normalizeSheetSettingKey(settingKey);
  if (!safeKey) return null;
  return repairRepo.getRepairSheetSetting(conn, safeKey);
}

async function upsertRepairSheetSetting(
  conn,
  settingKey,
  sheetUrl,
  updatedBy = "admin",
) {
  const safeKey = normalizeSheetSettingKey(settingKey);
  if (!safeKey) return { ok: false, error: "유효하지 않은 시트 설정 키입니다." };
  const parsed = parseGoogleSheetLink(sheetUrl);
  return repairRepo.upsertRepairSheetSetting(conn, safeKey, {
    sheetUrl: parsed.sheetUrl,
    sheetId: parsed.sheetId,
    sheetGid: parsed.sheetGid,
    updatedBy,
  });
}

module.exports = {
  normalizeSheetSettingKey,
  getRepairSheetSetting,
  upsertRepairSheetSetting,
};

