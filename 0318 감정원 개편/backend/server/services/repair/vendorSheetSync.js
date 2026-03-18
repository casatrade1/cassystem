const repairConstants = require("./constants");
const repairSheets = require("./sheets");
const repairUtils = require("./utils");
const vendorSheetInfo = require("./vendorSheetInfo");
const repairItems = require("./items");

const {
  INTERNAL_VENDOR_NAME,
  VENDOR_ACTIVE_SHEET_NAME,
  VENDOR_COMPLETED_SHEET_NAME,
  REPAIR_CASE_STATES,
} = repairConstants;

const { formatDateForSheet } = repairUtils;
const { resolveRepairVendorSheetInfo, resolveVendorSheetState } = vendorSheetInfo;
const { fetchRepairItemWithMeta } = repairItems;

const {
  upsertVendorSheetRow,
  deleteVendorSheetRowsByBarcode,
  sortVendorSheetRowsByBidDate,
} = repairSheets;

async function removeRepairCaseFromVendorSheets({ conn, decisionType, vendorName, barcode }) {
  const normalizedDecision = String(decisionType || "")
    .trim()
    .toUpperCase();
  if (!["INTERNAL", "EXTERNAL"].includes(normalizedDecision)) {
    return { ok: false, error: "내부/외부 수선건만 시트에서 삭제할 수 있습니다." };
  }
  const normalizedBarcode = String(barcode || "").trim();
  if (!normalizedBarcode) return { ok: false, error: "바코드가 없습니다." };

  const targetVendorName =
    normalizedDecision === "INTERNAL"
      ? INTERNAL_VENDOR_NAME
      : String(vendorName || "").trim();
  const vendorSheet = await resolveRepairVendorSheetInfo(conn, targetVendorName);
  if (!vendorSheet.sheetId) {
    return { ok: false, error: "시트가 연결되지 않아 삭제를 건너뜀" };
  }

  const activeDeleted = await deleteVendorSheetRowsByBarcode({
    sheetId: vendorSheet.sheetId,
    sheetGid: vendorSheet.sheetGid,
    sheetName: VENDOR_ACTIVE_SHEET_NAME,
    fallbackToFirst: true,
    barcode: normalizedBarcode,
  });
  if (activeDeleted?.error) return { ok: false, error: activeDeleted.error };
  const completedDeleted = await deleteVendorSheetRowsByBarcode({
    sheetId: vendorSheet.sheetId,
    sheetGid: vendorSheet.sheetGid,
    sheetName: VENDOR_COMPLETED_SHEET_NAME,
    fallbackToFirst: false,
    barcode: normalizedBarcode,
  });
  if (completedDeleted?.error) return { ok: false, error: completedDeleted.error };

  return {
    ok: true,
    removed: Number(activeDeleted?.removed || 0) + Number(completedDeleted?.removed || 0),
    removedActive: Number(activeDeleted?.removed || 0),
    removedCompleted: Number(completedDeleted?.removed || 0),
  };
}

async function syncRepairCaseToVendorSheet({
  conn,
  caseRow,
  itemRow,
  vendorSheet,
  vendorName,
  decisionType,
  sheetState,
  skipSort = false,
}) {
  const barcode = String(itemRow.internal_barcode || itemRow.external_barcode || "").trim();
  if (!barcode) return { ok: false, error: "내부바코드가 없어 시트 전송할 수 없습니다." };

  if (sheetState === "NONE") {
    const removed = await removeRepairCaseFromVendorSheets({
      conn,
      decisionType,
      vendorName,
      barcode,
    });
    return removed.ok ? { ok: true, removedOnly: true, removed } : removed;
  }

  if (!vendorSheet.sheetId) {
    return {
      ok: false,
      error:
        decisionType === "INTERNAL"
          ? "내부업체 시트 링크가 등록되지 않았습니다. 업체 설정에서 내부 시트를 등록하세요."
          : "외주업체 시트 링크가 등록되지 않았습니다. 업체 설정에서 외주 시트를 등록하세요.",
    };
  }

  const item = await fetchRepairItemWithMeta(conn, caseRow.item_id);
  const targetSheetName =
    sheetState === "COMPLETED" ? VENDOR_COMPLETED_SHEET_NAME : VENDOR_ACTIVE_SHEET_NAME;
  const pushed = await upsertVendorSheetRow({
    sheetId: vendorSheet.sheetId,
    sheetGid: vendorSheet.sheetGid,
    sheetName: targetSheetName,
    barcode,
    bidDate: formatDateForSheet(item?.scheduled_at),
    productTitle: item?.product_title || "",
    customerName: item?.company_name || item?.member_name || "",
    repairNote: caseRow.repair_note || "",
    repairAmount: caseRow.repair_amount,
    workPeriod: caseRow.repair_eta || "",
    vendorName,
    productImage: item?.product_image || "",
    progressFlag: caseRow.case_state === REPAIR_CASE_STATES.ACCEPTED ? "TRUE" : "FALSE",
  });
  if (pushed?.error) return { ok: false, error: pushed.error };

  const deleteFromOpposite =
    sheetState === "COMPLETED" ? VENDOR_ACTIVE_SHEET_NAME : VENDOR_COMPLETED_SHEET_NAME;
  const removedOpposite = await deleteVendorSheetRowsByBarcode({
    sheetId: vendorSheet.sheetId,
    sheetGid: vendorSheet.sheetGid,
    sheetName: deleteFromOpposite,
    fallbackToFirst: deleteFromOpposite === VENDOR_ACTIVE_SHEET_NAME,
    barcode,
  });
  if (removedOpposite?.error) return { ok: false, error: removedOpposite.error };

  if (!skipSort) {
    const sorted = await sortVendorSheetRowsByBidDate({
      sheetId: vendorSheet.sheetId,
      sheetGid: vendorSheet.sheetGid,
      sheetName: targetSheetName,
      fallbackToFirst: targetSheetName === VENDOR_ACTIVE_SHEET_NAME,
    });
    if (!sorted?.ok) return { ok: false, error: sorted.error || "시트 예정일 정렬 실패" };
  }

  return {
    ok: true,
    created: !!pushed.created,
    sheetName: targetSheetName,
    removedFromOpposite: Number(removedOpposite?.removed || 0),
    sortSkipped: !!skipSort,
  };
}

async function pushRepairCaseToDecisionSheet({
  conn,
  caseId,
  loginId,
  expectedDecisionType = "",
  skipSheetSort = false,
}) {
  const normalizedExpected = String(expectedDecisionType || "")
    .trim()
    .toUpperCase();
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
      i.internal_barcode,
      i.external_barcode
    FROM wms_repair_cases rc
    INNER JOIN wms_items i
      ON i.id = rc.item_id
    WHERE rc.id = ?
    LIMIT 1
    FOR UPDATE
    `,
    [caseId],
  );
  const row = rows[0] || null;
  if (!row) {
    return { ok: false, error: "수선건을 찾을 수 없습니다." };
  }

  const decisionType = String(row.decision_type || "")
    .trim()
    .toUpperCase();
  const caseState = String(row.case_state || "")
    .trim()
    .toUpperCase();
  if (!["INTERNAL", "EXTERNAL"].includes(decisionType)) {
    return { ok: false, error: "내부/외부 수선건만 시트 전송할 수 있습니다." };
  }
  if (
    [REPAIR_CASE_STATES.PRE_ARRIVAL, REPAIR_CASE_STATES.ARRIVED, REPAIR_CASE_STATES.REJECTED].includes(
      caseState,
    )
  ) {
    return { ok: false, error: "1단계(국내도착)/거절 건은 시트 전송 대상이 아닙니다." };
  }
  if (normalizedExpected && decisionType !== normalizedExpected) {
    return {
      ok: false,
      error:
        decisionType === "INTERNAL"
          ? "내부수선(INTERNAL) 건만 전송할 수 있습니다."
          : "외부수선(EXTERNAL) 건만 전송할 수 있습니다.",
    };
  }

  const barcode = String(row.internal_barcode || row.external_barcode || "").trim();
  if (!barcode) {
    return { ok: false, error: "내부바코드가 없어 시트 전송할 수 없습니다." };
  }

  const vendorName =
    decisionType === "INTERNAL"
      ? INTERNAL_VENDOR_NAME
      : String(row.vendor_name || "").trim();
  const vendorSheet = await resolveRepairVendorSheetInfo(conn, vendorName);
  if (!vendorSheet.sheetId) {
    return {
      ok: false,
      error:
        decisionType === "INTERNAL"
          ? "내부업체 시트 링크가 등록되지 않았습니다. 업체 설정에서 내부 시트를 등록하세요."
          : "외주업체 시트 링크가 등록되지 않았습니다. 업체 설정에서 외주 시트를 등록하세요.",
    };
  }

  const sheetState = resolveVendorSheetState(caseState);
  const synced = await syncRepairCaseToVendorSheet({
    conn,
    caseRow: row,
    itemRow: row,
    vendorSheet,
    vendorName:
      decisionType === "INTERNAL"
        ? INTERNAL_VENDOR_NAME
        : vendorSheet.vendorName || row.vendor_name || "",
    decisionType,
    sheetState,
    skipSort: !!skipSheetSort,
  });
  if (!synced?.ok) return { ok: false, error: synced.error };

  if (decisionType === "EXTERNAL") {
    await conn.query(
      `
      UPDATE wms_repair_cases
      SET case_state = CASE
            WHEN case_state IN ('READY_TO_SEND', 'PROPOSED', 'ACCEPTED', 'DONE') THEN case_state
            ELSE 'DRAFT'
          END,
          external_sent_at = NOW(),
          external_synced_at = CASE
            WHEN case_state IN ('READY_TO_SEND', 'PROPOSED', 'ACCEPTED', 'DONE') THEN external_synced_at
            ELSE NULL
          END,
          updated_by = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [loginId, caseId],
    );
  } else {
    await conn.query(
      `
      UPDATE wms_repair_cases
      SET internal_sent_at = NOW(),
          internal_synced_at = NOW(),
          updated_by = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [loginId, caseId],
    );
  }

  return {
    ok: true,
    decisionType,
    barcode,
    vendorName:
      decisionType === "INTERNAL"
        ? INTERNAL_VENDOR_NAME
        : vendorSheet.vendorName || row.vendor_name || "",
    created: !!synced.created,
    sheetState,
    sheetName: synced.sheetName || "",
  };
}

async function removeRepairCaseFromDecisionSheet({ conn, decisionType, vendorName, barcode }) {
  const normalizedDecision = String(decisionType || "")
    .trim()
    .toUpperCase();
  const normalizedBarcode = String(barcode || "").trim();
  if (!normalizedBarcode) {
    return { ok: false, error: "바코드가 없어 시트에서 삭제할 수 없습니다." };
  }
  if (!["INTERNAL", "EXTERNAL"].includes(normalizedDecision)) {
    return { ok: false, error: "내부/외부 수선건만 시트에서 삭제할 수 있습니다." };
  }
  return removeRepairCaseFromVendorSheets({
    conn,
    decisionType: normalizedDecision,
    vendorName,
    barcode: normalizedBarcode,
  });
}

module.exports = {
  removeRepairCaseFromVendorSheets,
  syncRepairCaseToVendorSheet,
  pushRepairCaseToDecisionSheet,
  removeRepairCaseFromDecisionSheet,
};
