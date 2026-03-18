const LOCATION_SEEDS = [
  { code: "DOMESTIC_ARRIVAL_ZONE", name: "국내도착존", sort: 10 },
  { code: "INTERNAL_REPAIR_ZONE", name: "내부수선존", sort: 40 },
  { code: "EXTERNAL_REPAIR_ZONE", name: "외부수선존", sort: 45 },
  { code: "REPAIR_DONE_ZONE", name: "수선완료존", sort: 50 },
  { code: "HOLD_ZONE", name: "HOLD존", sort: 60 },
  { code: "OUTBOUND_ZONE", name: "출고존", sort: 70 },
];

const LOCATION_NAME_MAP = LOCATION_SEEDS.reduce((acc, cur) => {
  acc[cur.code] = cur.name;
  return acc;
}, {});
LOCATION_NAME_MAP.REPAIR_TEAM_CHECK_ZONE = "내부수선존";
LOCATION_NAME_MAP.AUTH_ZONE = "출고존";

function normalizeLocationCode(locationCode) {
  if (locationCode === "AUTH_ZONE") return "OUTBOUND_ZONE";
  if (locationCode === "REPAIR_TEAM_CHECK_ZONE") return "INTERNAL_REPAIR_ZONE";
  return locationCode;
}

function statusByLocation(locationCode, requestType) {
  const normalizedLocationCode = normalizeLocationCode(locationCode);
  switch (locationCode) {
    case "DOMESTIC_ARRIVAL_ZONE":
    case "INBOUND_ZONE":
      return "DOMESTIC_ARRIVED";
    case "REPAIR_ZONE":
    case "INTERNAL_REPAIR_ZONE":
      return "INTERNAL_REPAIR_IN_PROGRESS";
    case "EXTERNAL_REPAIR_ZONE":
      return "EXTERNAL_REPAIR_IN_PROGRESS";
    case "REPAIR_DONE_ZONE":
      return "REPAIR_DONE";
    case "HOLD_ZONE":
      return "HOLD";
    case "OUTBOUND_ZONE":
      return "OUTBOUND_READY";
    default:
      break;
  }

  switch (normalizedLocationCode) {
    case "DOMESTIC_ARRIVAL_ZONE":
      return "DOMESTIC_ARRIVED";
    case "INTERNAL_REPAIR_ZONE":
      return "INTERNAL_REPAIR_IN_PROGRESS";
    case "EXTERNAL_REPAIR_ZONE":
      return "EXTERNAL_REPAIR_IN_PROGRESS";
    case "REPAIR_DONE_ZONE":
      return "REPAIR_DONE";
    case "HOLD_ZONE":
      return "HOLD";
    case "OUTBOUND_ZONE":
      return "OUTBOUND_READY";
    default:
      return "UNKNOWN";
  }
}

function workflowStageByLocation(locationCode) {
  const normalizedLocationCode = normalizeLocationCode(locationCode);
  switch (normalizedLocationCode) {
    case "DOMESTIC_ARRIVAL_ZONE":
    case "INBOUND_ZONE":
    case "HOLD_ZONE":
      return "domestic_arrived";
    case "REPAIR_ZONE":
    case "INTERNAL_REPAIR_ZONE":
    case "EXTERNAL_REPAIR_ZONE":
    case "REPAIR_DONE_ZONE":
      return "processing";
    case "OUTBOUND_ZONE":
      return "shipped";
    default:
      return null;
  }
}

module.exports = {
  LOCATION_SEEDS,
  LOCATION_NAME_MAP,
  normalizeLocationCode,
  statusByLocation,
  workflowStageByLocation,
};

