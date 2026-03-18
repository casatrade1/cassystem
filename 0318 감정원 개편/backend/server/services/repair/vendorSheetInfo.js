const repairUtils = require("./utils");

const { parseGoogleSheetLink } = repairUtils;

async function resolveRepairVendorSheetInfo(conn, vendorName) {
  const safeVendorName = String(vendorName || "").trim();
  if (!safeVendorName) {
    return { vendorName: null, sheetId: null, sheetGid: null, sheetUrl: null };
  }
  const [vendorRows] = await conn.query(
    `
    SELECT name, sheet_url, sheet_id, sheet_gid
    FROM wms_repair_vendors
    WHERE name = ?
    LIMIT 1
    `,
    [safeVendorName],
  );
  const vendor = vendorRows[0] || null;
  const parsedSheet = parseGoogleSheetLink(vendor?.sheet_url);
  return {
    vendorName: vendor?.name || safeVendorName,
    sheetUrl: vendor?.sheet_url || null,
    sheetId: vendor?.sheet_id || parsedSheet.sheetId,
    sheetGid: vendor?.sheet_gid || parsedSheet.sheetGid,
  };
}

function resolveVendorSheetState(caseState) {
  const normalized = String(caseState || "")
    .trim()
    .toUpperCase();
  if (normalized === REPAIR_CASE_STATES.DONE) return "COMPLETED";
  if (
    [
      REPAIR_CASE_STATES.DRAFT,
      REPAIR_CASE_STATES.READY_TO_SEND,
      REPAIR_CASE_STATES.PROPOSED,
      REPAIR_CASE_STATES.ACCEPTED,
    ].includes(normalized)
  ) {
    return "ACTIVE";
  }
  return "NONE";
}

module.exports = {
  resolveRepairVendorSheetInfo,
  resolveVendorSheetState,
};
const repairConstants = require("./constants");

const { REPAIR_CASE_STATES } = repairConstants;
