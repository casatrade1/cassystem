const repairConstants = require("./constants");

const { REPAIR_STAGE_CODES } = repairConstants;

function toDateKey(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

function toDateTimeKey(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${toDateKey(d)} ${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes(),
  ).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function toRepairStageLabel(stageCode) {
  switch (String(stageCode || "").trim().toUpperCase()) {
    case REPAIR_STAGE_CODES.DOMESTIC:
      return "1) 국내도착";
    case REPAIR_STAGE_CODES.EXTERNAL_WAITING:
      return "2) 외부견적대기";
    case REPAIR_STAGE_CODES.READY_TO_SEND:
      return "3) 견적완료/고객전송대기";
    case REPAIR_STAGE_CODES.PROPOSED:
      return "4) 고객응답대기";
    case REPAIR_STAGE_CODES.IN_PROGRESS:
      return "5) 진행중";
    case REPAIR_STAGE_CODES.DONE:
      return "6) 수선완료존";
    default:
      return "-";
  }
}

function toDecisionTypeLabel(decisionType) {
  const normalized = String(decisionType || "")
    .trim()
    .toUpperCase();
  if (normalized === "INTERNAL") return "내부";
  if (normalized === "EXTERNAL") return "외부";
  if (normalized === "NONE") return "무수선";
  return "-";
}

function toSheetSyncLabel(row) {
  const decisionType = String(row?.decision_type || "")
    .trim()
    .toUpperCase();
  if (decisionType === "INTERNAL") {
    if (row?.internal_synced_at) return "내부시트전송완료";
    if (row?.internal_sent_at) return "내부시트전송처리중";
    return "내부미전송";
  }
  if (decisionType === "EXTERNAL") {
    if (row?.external_synced_at) return "외주시트동기화완료";
    if (row?.external_sent_at) return "외주시트전송완료/견적대기";
    return "외부미전송";
  }
  if (decisionType === "NONE") {
    return "수선없음";
  }
  return "-";
}

module.exports = {
  toDateKey,
  toDateTimeKey,
  toRepairStageLabel,
  toDecisionTypeLabel,
  toSheetSyncLabel,
};

