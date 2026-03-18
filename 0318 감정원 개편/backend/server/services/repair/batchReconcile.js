const repairConstants = require("./constants");
const repairUtils = require("./utils");
const repairSheets = require("./sheets");
const vendorSheetInfo = require("./vendorSheetInfo");
const vendorSheetSync = require("./vendorSheetSync");
const overviewSync = require("./overviewSync");
const { ensureRepairTables } = require("./db");
const { reconcileDoneCasesToRepairDoneZone } = require("./reconcileDoneZone");

const {
  INTERNAL_VENDOR_NAME,
  VENDOR_ACTIVE_SHEET_NAME,
  VENDOR_COMPLETED_SHEET_NAME,
  REPAIR_CASE_STATES,
} = repairConstants;

const { parseGoogleSheetLink, normalizeBarcode } = repairUtils;
const { resolveRepairVendorSheetInfo, resolveVendorSheetState } = vendorSheetInfo;
const { pushRepairCaseToDecisionSheet } = vendorSheetSync;
const { cleanupVendorSheetRowsByAllowedBarcodes, sortVendorSheetRowsByBidDate } = repairSheets;
const { syncRepairDailyOverviewSheetSafe } = overviewSync;

async function executeBatchReconcile(conn, loginId, options = {}) {
  const targetVendorNames = new Set(
    (Array.isArray(options.vendorNames) ? options.vendorNames : [])
      .map((v) => String(v || "").trim())
      .filter(Boolean),
  );
  const hasVendorFilter = targetVendorNames.size > 0;
  const includeOverviewSync = options.includeOverviewSync !== false;
  const skipCleanup = options.skipCleanup === true;
  const skipSort = options.skipSort === true;
  const cursorIndex = Math.max(0, Number(options.cursorIndex || 0) || 0);
  const maxTargets = Math.max(0, Number(options.maxTargets || 0) || 0);

  await ensureRepairTables(conn);
  await reconcileDoneCasesToRepairDoneZone(conn);

  const [vendorRows] = await conn.query(
    `
    SELECT name, sheet_url, sheet_id, sheet_gid
    FROM wms_repair_vendors
    ORDER BY name ASC
    `,
  );

  const vendorInfoMap = new Map();
  for (const vendorRow of vendorRows) {
    const name = String(vendorRow?.name || "").trim();
    if (!name) continue;
    const parsedSheet = parseGoogleSheetLink(vendorRow?.sheet_url);
    vendorInfoMap.set(name, {
      name,
      sheetId: String(vendorRow?.sheet_id || parsedSheet.sheetId || "").trim(),
      sheetGid: String(vendorRow?.sheet_gid || parsedSheet.sheetGid || "").trim(),
    });
  }
  if (!vendorInfoMap.has(INTERNAL_VENDOR_NAME)) {
    const internalVendor = await resolveRepairVendorSheetInfo(conn, INTERNAL_VENDOR_NAME);
    vendorInfoMap.set(INTERNAL_VENDOR_NAME, {
      name: INTERNAL_VENDOR_NAME,
      sheetId: String(internalVendor?.sheetId || "").trim(),
      sheetGid: String(internalVendor?.sheetGid || "").trim(),
    });
  }

  const [caseRows] = await conn.query(`
    SELECT
      rc.id AS case_id,
      rc.item_id,
      rc.case_state,
      rc.decision_type,
      rc.vendor_name,
      i.internal_barcode,
      i.external_barcode,
      COALESCE(ci.original_scheduled_date, ci.scheduled_date, i.source_scheduled_date, rc.updated_at, i.updated_at, i.created_at) AS scheduled_at
    FROM wms_repair_cases rc
    INNER JOIN wms_items i
      ON i.id = rc.item_id
    LEFT JOIN direct_bids d
      ON i.source_bid_type = 'direct'
     AND i.source_bid_id = d.id
    LEFT JOIN live_bids l
      ON i.source_bid_type = 'live'
     AND i.source_bid_id = l.id
    LEFT JOIN crawled_items ci
      ON CONVERT(ci.item_id USING utf8mb4) =
         CONVERT(COALESCE(i.source_item_id, d.item_id, l.item_id) USING utf8mb4)
    ORDER BY scheduled_at ASC, rc.id ASC
  `);

  const mismatches = [];
  const targets = [];
  const desiredActiveByVendor = new Map();
  const desiredCompletedByVendor = new Map();

  for (const row of caseRows) {
    const caseId = Number(row.case_id || 0);
    const decisionType = String(row.decision_type || "").trim().toUpperCase();
    const caseState = String(row.case_state || "").trim().toUpperCase();
    if (!["INTERNAL", "EXTERNAL"].includes(decisionType)) continue;
    if (
      [REPAIR_CASE_STATES.PRE_ARRIVAL, REPAIR_CASE_STATES.ARRIVED, REPAIR_CASE_STATES.REJECTED].includes(
        caseState,
      )
    ) {
      continue;
    }

    const barcodeRaw = String(row.internal_barcode || row.external_barcode || "").trim();
    const barcode = normalizeBarcode(barcodeRaw);
    if (!barcode) {
      mismatches.push({
        code: "missing_barcode",
        caseId,
        reason: "내부바코드가 없어 시트 반영 대상에서 제외",
      });
      continue;
    }
    const vendorName =
      decisionType === "INTERNAL" ? INTERNAL_VENDOR_NAME : String(row.vendor_name || "").trim();
    if (hasVendorFilter && !targetVendorNames.has(vendorName)) continue;
    if (!vendorName) {
      mismatches.push({
        code: "missing_vendor",
        caseId,
        barcode: barcodeRaw,
        reason: "외부수선인데 업체명이 비어 있음",
      });
      continue;
    }
    const vendorConfig = vendorInfoMap.get(vendorName);
    if (!vendorConfig?.sheetId) {
      mismatches.push({
        code: "missing_sheet_link",
        caseId,
        vendorName,
        barcode: barcodeRaw,
        reason: "업체 시트 링크 없음",
      });
      continue;
    }

    const sheetState = resolveVendorSheetState(caseState);
    if (sheetState === "ACTIVE") {
      let set = desiredActiveByVendor.get(vendorName);
      if (!set) {
        set = new Set();
        desiredActiveByVendor.set(vendorName, set);
      }
      set.add(barcode);
    } else if (sheetState === "COMPLETED") {
      let set = desiredCompletedByVendor.get(vendorName);
      if (!set) {
        set = new Set();
        desiredCompletedByVendor.set(vendorName, set);
      }
      set.add(barcode);
    }
    targets.push({ caseId, decisionType, vendorName, barcode: barcodeRaw });
  }

  const processingTargets =
    maxTargets > 0 ? targets.slice(cursorIndex, cursorIndex + maxTargets) : targets;
  const nextCursorIndex =
    maxTargets > 0 && cursorIndex + processingTargets.length < targets.length
      ? cursorIndex + processingTargets.length
      : null;

  let syncedCount = 0;
  for (const target of processingTargets) {
    try {
      const pushed = await pushRepairCaseToDecisionSheet({
        conn,
        caseId: target.caseId,
        loginId,
        expectedDecisionType: target.decisionType,
        skipSheetSort: true,
      });
      if (pushed?.ok) syncedCount += 1;
      else {
        mismatches.push({
          code: "sheet_upsert_failed",
          caseId: target.caseId,
          vendorName: target.vendorName,
          barcode: target.barcode,
          reason: pushed?.error || "시트 반영 실패",
        });
      }
    } catch (error) {
      mismatches.push({
        code: "sheet_upsert_error",
        caseId: target.caseId,
        vendorName: target.vendorName,
        barcode: target.barcode,
        reason: error?.message || "시트 반영 중 예외",
      });
    }
  }

  let removedCount = 0;
  let sortedSheetCount = 0;
  for (const [vendorName, vendorConfig] of vendorInfoMap.entries()) {
    if (hasVendorFilter && !targetVendorNames.has(vendorName)) continue;
    if (!vendorConfig?.sheetId) continue;

    if (!skipCleanup) {
      const activeAllowed = [...(desiredActiveByVendor.get(vendorName) || new Set())];
      const completedAllowed = [...(desiredCompletedByVendor.get(vendorName) || new Set())];

      const cleanedActive = await cleanupVendorSheetRowsByAllowedBarcodes({
        sheetId: vendorConfig.sheetId,
        sheetGid: vendorConfig.sheetGid,
        sheetName: VENDOR_ACTIVE_SHEET_NAME,
        fallbackToFirst: false,
        allowedBarcodes: activeAllowed,
      });
      if (cleanedActive.ok) removedCount += Number(cleanedActive.removed || 0);
      else {
        mismatches.push({
          code: "sheet_cleanup_failed",
          vendorName,
          reason: cleanedActive.error || "진행중 시트 정리 실패",
        });
      }

      const cleanedCompleted = await cleanupVendorSheetRowsByAllowedBarcodes({
        sheetId: vendorConfig.sheetId,
        sheetGid: vendorConfig.sheetGid,
        sheetName: VENDOR_COMPLETED_SHEET_NAME,
        fallbackToFirst: false,
        allowedBarcodes: completedAllowed,
      });
      if (cleanedCompleted.ok) removedCount += Number(cleanedCompleted.removed || 0);
      else {
        mismatches.push({
          code: "sheet_cleanup_failed",
          vendorName,
          reason: cleanedCompleted.error || "완료 시트 정리 실패",
        });
      }
    }

    if (!skipSort) {
      const sortedActive = await sortVendorSheetRowsByBidDate({
        sheetId: vendorConfig.sheetId,
        sheetGid: vendorConfig.sheetGid,
        sheetName: VENDOR_ACTIVE_SHEET_NAME,
        fallbackToFirst: false,
      });
      if (sortedActive.ok && sortedActive.sorted) sortedSheetCount += 1;
      if (!sortedActive.ok) {
        mismatches.push({
          code: "sheet_sort_failed",
          vendorName,
          reason: sortedActive.error || "진행중 시트 정렬 실패",
        });
      }

      const sortedCompleted = await sortVendorSheetRowsByBidDate({
        sheetId: vendorConfig.sheetId,
        sheetGid: vendorConfig.sheetGid,
        sheetName: VENDOR_COMPLETED_SHEET_NAME,
        fallbackToFirst: false,
      });
      if (sortedCompleted.ok && sortedCompleted.sorted) sortedSheetCount += 1;
      if (!sortedCompleted.ok) {
        mismatches.push({
          code: "sheet_sort_failed",
          vendorName,
          reason: sortedCompleted.error || "완료 시트 정렬 실패",
        });
      }
    }
  }

  const overviewSyncResult = includeOverviewSync
    ? await syncRepairDailyOverviewSheetSafe(conn, "batch-reconcile")
    : { ok: true, skipped: true, reason: "overview sync skipped" };

  return {
    message: `일괄 업데이트 완료: 적용 ${syncedCount}건 / 정리 ${removedCount}건 / 불일치 ${mismatches.length}건`,
    result: {
      targetCount: targets.length,
      processedTargetCount: processingTargets.length,
      cursorIndex,
      nextCursorIndex,
      hasMore: nextCursorIndex !== null,
      syncedCount,
      removedCount,
      mismatchCount: mismatches.length,
      mismatches: mismatches.slice(0, 50),
      sortedSheetCount,
      overviewSynced: !!overviewSyncResult.ok,
    },
  };
}

module.exports = {
  executeBatchReconcile,
};
