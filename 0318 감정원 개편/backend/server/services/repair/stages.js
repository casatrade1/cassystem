const repairConstants = require("./constants");

const { REPAIR_CASE_STATES, REPAIR_STAGE_CODES } = repairConstants;

function normalizeLocationCode(locationCode) {
  if (locationCode === "AUTH_ZONE") return "OUTBOUND_ZONE";
  if (locationCode === "REPAIR_TEAM_CHECK_ZONE") return "INTERNAL_REPAIR_ZONE";
  return locationCode;
}

function normalizeRepairStage(stage) {
  const raw = String(stage || "")
    .trim()
    .toUpperCase();
  if (raw === "1" || raw === REPAIR_STAGE_CODES.DOMESTIC) {
    return REPAIR_STAGE_CODES.DOMESTIC;
  }
  if (raw === "2" || raw === REPAIR_STAGE_CODES.EXTERNAL_WAITING) {
    return REPAIR_STAGE_CODES.EXTERNAL_WAITING;
  }
  if (raw === "3" || raw === REPAIR_STAGE_CODES.READY_TO_SEND) {
    return REPAIR_STAGE_CODES.READY_TO_SEND;
  }
  if (raw === "4" || raw === REPAIR_STAGE_CODES.PROPOSED) {
    return REPAIR_STAGE_CODES.PROPOSED;
  }
  if (raw === "5" || raw === REPAIR_STAGE_CODES.IN_PROGRESS) {
    return REPAIR_STAGE_CODES.IN_PROGRESS;
  }
  if (raw === "6" || raw === REPAIR_STAGE_CODES.DONE) {
    return REPAIR_STAGE_CODES.DONE;
  }
  if (raw === "7" || raw === REPAIR_STAGE_CODES.NO_REPAIR_SHIP_READY) {
    return REPAIR_STAGE_CODES.NO_REPAIR_SHIP_READY;
  }
  return "";
}

function deriveRepairStage(caseState, decisionType, currentLocationCode) {
  const stageCaseState = String(caseState || "")
    .trim()
    .toUpperCase();
  const stageDecisionType = String(decisionType || "")
    .trim()
    .toUpperCase();
  const zoneCode = String(currentLocationCode || "")
    .trim()
    .toUpperCase();

  if (zoneCode === "OUTBOUND_ZONE") {
    return "";
  }
  if (
    stageDecisionType === "NONE" ||
    stageCaseState === REPAIR_CASE_STATES.REJECTED
  ) {
    return REPAIR_STAGE_CODES.NO_REPAIR_SHIP_READY;
  }
  if (
    zoneCode === "REPAIR_DONE_ZONE" ||
    stageCaseState === REPAIR_CASE_STATES.DONE
  ) {
    return REPAIR_STAGE_CODES.DONE;
  }
  if (
    ["INTERNAL_REPAIR_ZONE", "EXTERNAL_REPAIR_ZONE"].includes(zoneCode) ||
    stageCaseState === REPAIR_CASE_STATES.ACCEPTED
  ) {
    return REPAIR_STAGE_CODES.IN_PROGRESS;
  }
  if (stageCaseState === REPAIR_CASE_STATES.PROPOSED) {
    return REPAIR_STAGE_CODES.PROPOSED;
  }
  if (
    [REPAIR_CASE_STATES.READY_TO_SEND, REPAIR_CASE_STATES.REJECTED].includes(stageCaseState)
  ) {
    return REPAIR_STAGE_CODES.READY_TO_SEND;
  }
  if (
    stageDecisionType === "EXTERNAL" &&
    stageCaseState === REPAIR_CASE_STATES.DRAFT
  ) {
    return REPAIR_STAGE_CODES.EXTERNAL_WAITING;
  }
  return REPAIR_STAGE_CODES.DOMESTIC;
}

module.exports = {
  normalizeLocationCode,
  normalizeRepairStage,
  deriveRepairStage,
};
