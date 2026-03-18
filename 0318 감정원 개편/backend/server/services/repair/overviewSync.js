const repairSheets = require("./sheets");
const repairConstants = require("./constants");
const repairUtils = require("./utils");
const sheetSettingsStore = require("./sheetSettingsStore");
const vendorSheetInfo = require("./vendorSheetInfo");
const stageUtils = require("./stages");
const labels = require("./labels");
const { pool } = require("./db");

const {
  INTERNAL_VENDOR_NAME,
  DEFAULT_REPAIR_MAIN_SHEET_NAME,
  DEFAULT_REPAIR_COMPLETED_SHEET_NAME,
  SHEET_SETTING_KEYS,
} = repairConstants;

const {
  SHEET_IMAGE_BASE_URL,
  getSheetsClient,
  ensureGoogleSheetTab,
} = repairSheets;

const {
  toAmount,
  formatDateForSheet,
  sanitizeProductTitle,
  normalizeBarcode,
  normalizeHeader,
  columnIndexToA1,
  toSheetImageFormula,
} = repairUtils;

const { getRepairSheetSetting } = sheetSettingsStore;
const { resolveRepairVendorSheetInfo } = vendorSheetInfo;
const { normalizeLocationCode, deriveRepairStage } = stageUtils;
const {
  toDateTimeKey,
  toRepairStageLabel,
  toDecisionTypeLabel,
  toSheetSyncLabel,
} = labels;

function toSheetImageFormulaWithBase(imageUrlRaw) {
  return toSheetImageFormula(imageUrlRaw, {
    sheetImageBaseUrl: SHEET_IMAGE_BASE_URL,
  });
}

async function resolveRepairMainSheetConfig(conn) {
  const configuredMain = await getRepairSheetSetting(conn, SHEET_SETTING_KEYS.MAIN_OVERVIEW);
  if (configuredMain?.sheetId) {
    return {
      sheetId: configuredMain.sheetId,
      sheetGid: configuredMain.sheetGid || null,
      sheetName: DEFAULT_REPAIR_MAIN_SHEET_NAME,
      configuredBy: "DB",
    };
  }

  const envSheetId = String(process.env.REPAIR_MAIN_SHEET_ID || "").trim();
  const envSheetGid = String(process.env.REPAIR_MAIN_SHEET_GID || "").trim();
  const envSheetName = String(process.env.REPAIR_MAIN_SHEET_NAME || "").trim();
  if (envSheetId) {
    return {
      sheetId: envSheetId,
      sheetGid: envSheetGid || null,
      sheetName: envSheetName || DEFAULT_REPAIR_MAIN_SHEET_NAME,
      configuredBy: "ENV",
    };
  }

  const internalVendor = await resolveRepairVendorSheetInfo(conn, INTERNAL_VENDOR_NAME);
  return {
    sheetId: internalVendor.sheetId || null,
    // 내부업체 시트 gid를 메인집계 탭 gid로 재사용하면 상세탭이 덮어써질 수 있음.
    // 메인집계는 같은 스프레드시트 내에서도 시트명(수선_전체현황) 기준으로 찾고,
    // 없으면 새로 생성한다.
    sheetGid: envSheetGid || null,
    sheetName: envSheetName || DEFAULT_REPAIR_MAIN_SHEET_NAME,
    configuredBy: "INTERNAL_VENDOR_FALLBACK",
  };
}

async function resolveRepairCompletedSheetConfig(conn) {
  const configuredCompleted = await getRepairSheetSetting(
    conn,
    SHEET_SETTING_KEYS.COMPLETED_HISTORY,
  );
  if (configuredCompleted?.sheetId) {
    return {
      sheetId: configuredCompleted.sheetId,
      sheetGid: configuredCompleted.sheetGid || null,
      sheetName: DEFAULT_REPAIR_COMPLETED_SHEET_NAME,
      configuredBy: "DB",
    };
  }

  const envSheetId = String(process.env.REPAIR_COMPLETED_SHEET_ID || "").trim();
  const envSheetGid = String(process.env.REPAIR_COMPLETED_SHEET_GID || "").trim();
  const envSheetName = String(process.env.REPAIR_COMPLETED_SHEET_NAME || "").trim();
  if (envSheetId) {
    return {
      sheetId: envSheetId,
      sheetGid: envSheetGid || null,
      sheetName: envSheetName || DEFAULT_REPAIR_COMPLETED_SHEET_NAME,
      configuredBy: "ENV",
    };
  }

  const mainSheet = await resolveRepairMainSheetConfig(conn);
  return {
    sheetId: mainSheet.sheetId || null,
    sheetGid: envSheetGid || null,
    sheetName: envSheetName || DEFAULT_REPAIR_COMPLETED_SHEET_NAME,
    configuredBy: "MAIN_SHEET_FALLBACK",
  };
}

async function syncRepairDailyOverviewSheet(conn) {
  const mainSheetConfig = await resolveRepairMainSheetConfig(conn);
  if (!mainSheetConfig.sheetId) {
    return {
      ok: false,
      skipped: true,
      reason:
        "메인 시트 ID가 없습니다. REPAIR_MAIN_SHEET_ID 또는 내부업체 시트 링크를 먼저 설정하세요.",
    };
  }

  const [rows] = await conn.query(
    `
    SELECT
      i.id,
      COALESCE(NULLIF(TRIM(i.internal_barcode), ''), NULLIF(TRIM(i.external_barcode), '')) AS internal_barcode,
      COALESCE(u.company_name, i.member_name) AS member_name,
      COALESCE(ci.original_title, ci.title) AS product_title,
      i.current_location_code,
      i.current_status,
      COALESCE(ci.original_scheduled_date, ci.scheduled_date, i.source_scheduled_date, rc.updated_at, i.updated_at, i.created_at) AS scheduled_at,
      COALESCE(rc.updated_at, i.updated_at, i.created_at) AS updated_at,
      COALESCE(
        NULLIF(TRIM(ci.image), ''),
        CASE
          WHEN JSON_VALID(ci.additional_images) THEN
            NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ci.additional_images, '$[0]'))), '')
          ELSE NULL
        END,
        ''
      ) AS product_image,
      rc.id AS case_id,
      rc.case_state,
      rc.decision_type,
      rc.vendor_name,
      rc.repair_amount,
      rc.repair_eta,
      rc.repair_note,
      rc.external_sent_at,
      rc.external_synced_at,
      rc.internal_sent_at,
      rc.internal_synced_at
    FROM wms_items i
    LEFT JOIN wms_repair_cases rc
      ON rc.item_id = i.id
    LEFT JOIN direct_bids d
      ON i.source_bid_type = 'direct'
     AND i.source_bid_id = d.id
    LEFT JOIN live_bids l
      ON i.source_bid_type = 'live'
     AND i.source_bid_id = l.id
    LEFT JOIN users u
      ON u.id = COALESCE(d.user_id, l.user_id)
    LEFT JOIN crawled_items ci
      ON CONVERT(ci.item_id USING utf8mb4) =
         CONVERT(COALESCE(i.source_item_id, d.item_id, l.item_id) USING utf8mb4)
    WHERE
      rc.id IS NOT NULL
      AND UPPER(TRIM(COALESCE(rc.case_state, ''))) NOT IN ('ARRIVED', 'PRE_ARRIVAL')
      AND UPPER(TRIM(COALESCE(rc.decision_type, ''))) IN ('INTERNAL', 'EXTERNAL', 'NONE')
      AND (
        NULLIF(TRIM(i.internal_barcode), '') IS NOT NULL
        OR NULLIF(TRIM(i.external_barcode), '') IS NOT NULL
      )
    `,
  );

  const normalizedRows = rows
    .map((row) => {
      const stageCode = deriveRepairStage(
        row.case_state,
        row.decision_type,
        normalizeLocationCode(row.current_location_code),
      );
      // 수선_전체현황 시트는 수선관리 전체 단계(2~6)를 보여준다.
      // 별도 완료누적 이력은 수선_완료내역 시트에서 계속 관리한다.
      const decisionType = String(row.decision_type || "")
        .trim()
        .toUpperCase();
      const normalizedZone = normalizeLocationCode(row.current_location_code);
      const repairAmount = toAmount(row.repair_amount);
      const barcode = String(row.internal_barcode || "").trim();
      if (!barcode) return null;
      const scheduledAtRawTs = new Date(row.scheduled_at || 0).getTime();
      const scheduledAtTs = Number.isFinite(scheduledAtRawTs)
        ? scheduledAtRawTs
        : Number.MAX_SAFE_INTEGER;
      const updatedAtTs = new Date(row.updated_at || 0).getTime() || 0;

      return {
        scheduledAtTs,
        updatedAtTs,
        barcode,
        rowValues: [
          toDateTimeKey(row.updated_at),
          formatDateForSheet(row.scheduled_at),
          barcode,
          String(row.member_name || "").trim(),
          sanitizeProductTitle(row.product_title || ""),
          toSheetImageFormulaWithBase(row.product_image || ""),
          toRepairStageLabel(stageCode),
          toDecisionTypeLabel(decisionType),
          decisionType === "INTERNAL"
            ? INTERNAL_VENDOR_NAME
            : String(row.vendor_name || "").trim() || "-",
          repairAmount !== null ? repairAmount : "",
          String(row.repair_eta || "").trim(),
          toSheetSyncLabel(row),
          String(row.case_state || "").trim() || "-",
          String(normalizedZone || "").trim() || "-",
          String(row.current_status || "").trim() || "-",
          String(row.repair_note || "").trim(),
        ],
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (a.scheduledAtTs !== b.scheduledAtTs) return a.scheduledAtTs - b.scheduledAtTs;
      if (a.updatedAtTs !== b.updatedAtTs) return a.updatedAtTs - b.updatedAtTs;
      return String(a.barcode || "").localeCompare(String(b.barcode || ""));
    });

  const values = [
    [
      "최종업데이트",
      "예정일",
      "내부바코드",
      "회원사",
      "상품명",
      "사진",
      "단계",
      "처리구분",
      "업체",
      "견적금액(원)",
      "예상일",
      "시트상태",
      "케이스상태",
      "존코드",
      "상태코드",
      "수선요청내용",
    ],
    ...normalizedRows.map((entry) => entry.rowValues),
  ];

  const sheets = await getSheetsClient();
  const tabInfo = await ensureGoogleSheetTab({
    sheets,
    spreadsheetId: mainSheetConfig.sheetId,
    sheetGid: mainSheetConfig.sheetGid,
    sheetName: mainSheetConfig.sheetName,
    createIfMissing: true,
  });
  if (tabInfo.error) {
    return { ok: false, reason: tabInfo.error };
  }

  const tabName = String(tabInfo.title || "").replace(/'/g, "''");
  const width = Math.max(1, values[0].length);
  const height = Math.max(1, values.length);
  const endCell = `${columnIndexToA1(width - 1)}${height}`;
  await sheets.spreadsheets.values.clear({
    spreadsheetId: mainSheetConfig.sheetId,
    range: `'${tabName}'!A1:Z5000`,
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: mainSheetConfig.sheetId,
    range: `'${tabName}'!A1:${endCell}`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values },
  });

  return {
    ok: true,
    spreadsheetId: mainSheetConfig.sheetId,
    sheetName: tabInfo.title,
    rowCount: normalizedRows.length,
  };
}

async function syncRepairCompletedHistorySheet(conn) {
  const completedSheetConfig = await resolveRepairCompletedSheetConfig(conn);
  if (!completedSheetConfig.sheetId) {
    return {
      ok: false,
      skipped: true,
      reason:
        "완료누적 시트 ID가 없습니다. REPAIR_COMPLETED_SHEET_ID 또는 내부업체 시트 링크를 먼저 설정하세요.",
    };
  }

  const [rows] = await conn.query(
    `
    SELECT
      i.id,
      COALESCE(NULLIF(TRIM(i.internal_barcode), ''), NULLIF(TRIM(i.external_barcode), '')) AS internal_barcode,
      COALESCE(u.company_name, i.member_name) AS member_name,
      COALESCE(ci.original_title, ci.title) AS product_title,
      COALESCE(
        NULLIF(TRIM(ci.image), ''),
        CASE
          WHEN JSON_VALID(ci.additional_images) THEN
            NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ci.additional_images, '$[0]'))), '')
          ELSE NULL
        END,
        ''
      ) AS product_image,
      i.current_location_code,
      i.current_status,
      COALESCE(ci.original_scheduled_date, ci.scheduled_date, i.source_scheduled_date, rc.updated_at, i.updated_at, i.created_at) AS scheduled_at,
      COALESCE(rc.completed_at, rc.updated_at, i.updated_at, i.created_at) AS updated_at,
      rc.id AS case_id,
      rc.case_state,
      rc.decision_type,
      rc.vendor_name,
      rc.repair_amount,
      rc.repair_eta,
      rc.repair_note,
      rc.external_sent_at,
      rc.external_synced_at,
      rc.internal_sent_at,
      rc.internal_synced_at
    FROM wms_items i
    LEFT JOIN wms_repair_cases rc
      ON rc.item_id = i.id
    LEFT JOIN direct_bids d
      ON i.source_bid_type = 'direct'
     AND i.source_bid_id = d.id
    LEFT JOIN live_bids l
      ON i.source_bid_type = 'live'
     AND i.source_bid_id = l.id
    LEFT JOIN users u
      ON u.id = COALESCE(d.user_id, l.user_id)
    LEFT JOIN crawled_items ci
      ON CONVERT(ci.item_id USING utf8mb4) =
         CONVERT(COALESCE(i.source_item_id, d.item_id, l.item_id) USING utf8mb4)
    WHERE
      rc.id IS NOT NULL
      AND UPPER(TRIM(COALESCE(rc.case_state, ''))) = 'DONE'
      AND UPPER(TRIM(COALESCE(rc.decision_type, ''))) IN ('INTERNAL', 'EXTERNAL', 'NONE')
      AND (
        NULLIF(TRIM(i.internal_barcode), '') IS NOT NULL
        OR NULLIF(TRIM(i.external_barcode), '') IS NOT NULL
      )
    ORDER BY COALESCE(rc.completed_at, rc.updated_at, i.updated_at, i.created_at) ASC
    `,
  );

  const completedRows = rows
    .map((row) => {
      const decisionType = String(row.decision_type || "")
        .trim()
        .toUpperCase();
      const normalizedZone = normalizeLocationCode(row.current_location_code);
      const stageLabel =
        normalizedZone === "OUTBOUND_ZONE" ? "출고완료" : "6) 수선완료존";
      const repairAmount = toAmount(row.repair_amount);
      const barcode = String(row.internal_barcode || "").trim();
      if (!barcode) return null;
      const scheduledAtRawTs = new Date(row.scheduled_at || 0).getTime();
      const scheduledAtTs = Number.isFinite(scheduledAtRawTs)
        ? scheduledAtRawTs
        : Number.MAX_SAFE_INTEGER;
      const updatedAtTs = new Date(row.updated_at || 0).getTime() || 0;

      return {
        scheduledAtTs,
        updatedAtTs,
        barcode,
        rowValues: [
          toDateTimeKey(row.updated_at),
          formatDateForSheet(row.scheduled_at),
          barcode,
          String(row.member_name || "").trim(),
          sanitizeProductTitle(row.product_title || ""),
          toSheetImageFormulaWithBase(row.product_image || ""),
          stageLabel,
          toDecisionTypeLabel(decisionType),
          decisionType === "INTERNAL"
            ? INTERNAL_VENDOR_NAME
            : String(row.vendor_name || "").trim() || "-",
          repairAmount !== null ? repairAmount : "",
          String(row.repair_eta || "").trim(),
          toSheetSyncLabel(row),
          String(row.case_state || "").trim() || "-",
          String(normalizedZone || "").trim() || "-",
          String(row.current_status || "").trim() || "-",
          String(row.repair_note || "").trim(),
        ],
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (a.scheduledAtTs !== b.scheduledAtTs) return a.scheduledAtTs - b.scheduledAtTs;
      if (a.updatedAtTs !== b.updatedAtTs) return a.updatedAtTs - b.updatedAtTs;
      return String(a.barcode || "").localeCompare(String(b.barcode || ""));
    })
    .map((entry) => entry.rowValues);

  const headers = [
    "최종업데이트",
    "예정일",
    "내부바코드",
    "회원사",
    "상품명",
    "사진",
    "단계",
    "처리구분",
    "업체",
    "견적금액(원)",
    "예상일",
    "시트상태",
    "케이스상태",
    "존코드",
    "상태코드",
    "수선요청내용",
  ];
  const barcodeIdx = 2;
  const imageIdx = 5;

  const sheets = await getSheetsClient();
  const tabInfo = await ensureGoogleSheetTab({
    sheets,
    spreadsheetId: completedSheetConfig.sheetId,
    sheetGid: completedSheetConfig.sheetGid,
    sheetName: completedSheetConfig.sheetName,
    createIfMissing: true,
  });
  if (tabInfo.error) {
    return { ok: false, reason: tabInfo.error };
  }

  const tabName = String(tabInfo.title || "").replace(/'/g, "''");
  const range = `'${tabName}'!A1:${columnIndexToA1(headers.length - 1)}5000`;
  const valuesRes = await sheets.spreadsheets.values.get({
    spreadsheetId: completedSheetConfig.sheetId,
    range,
    valueRenderOption: "FORMULA",
  });
  const existingRows = Array.isArray(valuesRes?.data?.values)
    ? valuesRes.data.values
    : [];

  const hasHeader =
    existingRows.length > 0 &&
    normalizeHeader(existingRows[0]?.[0]) === normalizeHeader(headers[0]) &&
    normalizeHeader(existingRows[0]?.[2]) === normalizeHeader(headers[2]);

  if (!hasHeader) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: completedSheetConfig.sheetId,
      range: `'${tabName}'!A1:${columnIndexToA1(headers.length - 1)}1`,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: [headers] },
    });
  }

  const rowMap = new Map();
  const rowsForIndex = hasHeader ? existingRows : [];
  for (let i = 1; i < rowsForIndex.length; i += 1) {
    const row = rowsForIndex[i] || [];
    const key = normalizeBarcode(row[barcodeIdx]);
    if (!key) continue;
    rowMap.set(key, { rowNo: i + 1, row });
  }

  let updatedCount = 0;
  let appendedCount = 0;

  for (const values of completedRows) {
    const barcodeKey = normalizeBarcode(values[barcodeIdx]);
    if (!barcodeKey) continue;
    const existing = rowMap.get(barcodeKey);
    if (existing) {
      const rowNo = existing.rowNo;
      const nextValues = Array.from(
        { length: headers.length },
        (_, idx) => values[idx] ?? "",
      );
      if (!String(nextValues[imageIdx] || "").trim() && String(existing.row[imageIdx] || "").trim()) {
        nextValues[imageIdx] = existing.row[imageIdx];
      }
      await sheets.spreadsheets.values.update({
        spreadsheetId: completedSheetConfig.sheetId,
        range: `'${tabName}'!A${rowNo}:${columnIndexToA1(headers.length - 1)}${rowNo}`,
        valueInputOption: "USER_ENTERED",
        requestBody: { values: [nextValues] },
      });
      updatedCount += 1;
      continue;
    }

    await sheets.spreadsheets.values.append({
      spreadsheetId: completedSheetConfig.sheetId,
      range: `'${tabName}'!A:${columnIndexToA1(headers.length - 1)}`,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: [values] },
    });
    appendedCount += 1;
  }

  return {
    ok: true,
    spreadsheetId: completedSheetConfig.sheetId,
    sheetName: tabInfo.title,
    sourceCount: completedRows.length,
    updatedCount,
    appendedCount,
  };
}

async function syncRepairDailyOverviewSheetSafe(conn, contextLabel = "") {
  return queueRepairOverviewSync(contextLabel);
}

const REPAIR_OVERVIEW_SYNC_DELAY_MS = Math.max(
  1000,
  Number(process.env.REPAIR_OVERVIEW_SYNC_DELAY_MS || 3 * 60 * 1000),
);
const REPAIR_OVERVIEW_SYNC_INTERVAL_MS = Math.max(
  60 * 1000,
  Number(process.env.REPAIR_OVERVIEW_SYNC_INTERVAL_MS || 30 * 60 * 1000),
);
const MAX_CONTEXT_ENTRIES = 20;

const overviewSyncState = {
  timer: null,
  timerDueAt: 0,
  periodicTimer: null,
  running: false,
  rerunRequested: false,
  dirty: false,
  contexts: new Set(),
  lastRunAt: 0,
  schedulerStarted: false,
};

function collectContexts() {
  const contexts = [...overviewSyncState.contexts].filter(Boolean);
  overviewSyncState.contexts.clear();
  if (!contexts.length) return "";
  return contexts.slice(0, MAX_CONTEXT_ENTRIES).join(",");
}

function queueRepairOverviewSync(contextLabel = "") {
  const context = String(contextLabel || "").trim();
  if (context) {
    overviewSyncState.contexts.add(context);
    if (overviewSyncState.contexts.size > MAX_CONTEXT_ENTRIES) {
      const first = overviewSyncState.contexts.values().next().value;
      overviewSyncState.contexts.delete(first);
    }
  }
  overviewSyncState.dirty = true;
  ensureOverviewSyncScheduler();
  scheduleDebouncedOverviewSync(REPAIR_OVERVIEW_SYNC_DELAY_MS);
  return {
    ok: true,
    queued: true,
    skipped: true,
    reason: `queued (${Math.round(REPAIR_OVERVIEW_SYNC_DELAY_MS / 1000)}s debounce)`,
    rowCount: 0,
    completed: null,
    nextRunAt: overviewSyncState.timerDueAt
      ? new Date(overviewSyncState.timerDueAt).toISOString()
      : null,
  };
}

function scheduleDebouncedOverviewSync(delayMs) {
  if (overviewSyncState.timer) return;
  overviewSyncState.timerDueAt = Date.now() + Math.max(0, Number(delayMs || 0));
  overviewSyncState.timer = setTimeout(() => {
    overviewSyncState.timer = null;
    overviewSyncState.timerDueAt = 0;
    void runOverviewSyncIfNeeded("debounced", { force: false });
  }, delayMs);
  if (typeof overviewSyncState.timer.unref === "function") {
    overviewSyncState.timer.unref();
  }
}

async function runOverviewSyncIfNeeded(trigger, { force = false } = {}) {
  if (overviewSyncState.running) {
    overviewSyncState.rerunRequested = true;
    return;
  }
  if (!force && !overviewSyncState.dirty) return;

  if (overviewSyncState.timer) {
    clearTimeout(overviewSyncState.timer);
    overviewSyncState.timer = null;
    overviewSyncState.timerDueAt = 0;
  }

  const contextSummary = collectContexts();
  const contextLabel = contextSummary
    ? `${trigger}:${contextSummary}`
    : String(trigger || "queued");

  overviewSyncState.running = true;
  overviewSyncState.dirty = false;
  try {
    const conn = await pool.getConnection();
    try {
      await runRepairOverviewSyncImmediate(conn, contextLabel);
    } finally {
      conn.release();
    }
    overviewSyncState.lastRunAt = Date.now();
  } catch (error) {
    overviewSyncState.dirty = true;
    console.error(
      `repair overview queued sync failed${contextLabel ? ` (${contextLabel})` : ""}:`,
      error,
    );
  } finally {
    overviewSyncState.running = false;
    if (overviewSyncState.rerunRequested || overviewSyncState.dirty) {
      overviewSyncState.rerunRequested = false;
      scheduleDebouncedOverviewSync(REPAIR_OVERVIEW_SYNC_DELAY_MS);
    }
  }
}

function ensureOverviewSyncScheduler() {
  if (overviewSyncState.schedulerStarted) return;
  overviewSyncState.schedulerStarted = true;
  overviewSyncState.periodicTimer = setInterval(() => {
    void runOverviewSyncIfNeeded("periodic", { force: true });
  }, REPAIR_OVERVIEW_SYNC_INTERVAL_MS);
  if (typeof overviewSyncState.periodicTimer.unref === "function") {
    overviewSyncState.periodicTimer.unref();
  }
}

async function runRepairOverviewSyncImmediate(conn, contextLabel = "") {
  let mainResult = null;
  let completedResult = null;
  try {
    mainResult = await syncRepairDailyOverviewSheet(conn);
  } catch (error) {
    const reason = error?.message || "알 수 없는 오류";
    console.error(
      `repair main sheet sync error${contextLabel ? ` (${contextLabel})` : ""}:`,
      error,
    );
    mainResult = { ok: false, reason };
  }

  try {
    completedResult = await syncRepairCompletedHistorySheet(conn);
  } catch (error) {
    const reason = error?.message || "알 수 없는 오류";
    console.error(
      `repair completed sheet sync error${contextLabel ? ` (${contextLabel})` : ""}:`,
      error,
    );
    completedResult = { ok: false, reason };
  }

  return {
    ok: !!mainResult?.ok,
    skipped: !!mainResult?.skipped,
    reason: mainResult?.reason || null,
    rowCount: Number(mainResult?.rowCount || 0),
    completed: completedResult || null,
  };
}

ensureOverviewSyncScheduler();

module.exports = {
  resolveRepairMainSheetConfig,
  resolveRepairCompletedSheetConfig,
  syncRepairDailyOverviewSheet,
  syncRepairCompletedHistorySheet,
  syncRepairDailyOverviewSheetSafe,
  queueRepairOverviewSync,
};
