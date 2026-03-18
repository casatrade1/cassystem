const path = require("path");
const { google } = require("googleapis");

const repairUtils = require("./utils");

const {
  toAmount,
  normalizeHeader,
  getHeaderIndex,
  normalizeBarcode,
  toSheetImageFormula,
  columnIndexToA1,
} = repairUtils;

let sheetsClientPromise = null;

const SHEET_IMAGE_BASE_URL = String(process.env.FRONTEND_URL || "https://casastrade.com")
  .trim()
  .replace(/\/+$/, "");

const SHEET_COL_CANDIDATES = {
  barcode: ["internal_barcode", "barcode", "내부바코드", "내부 바코드", "바코드"],
  quote: [
    "quote_amount",
    "repair_amount",
    "견적금액",
    "수선금액",
    "견적",
    "금액",
    "견적금액(엔)",
    "견적금액(원)",
    "견적가",
    "수선비",
    "금액(원)",
  ],
  eta: [
    "eta_days",
    "예상일",
    "예상소요일",
    "소요일",
    "예상완료일",
    "예상일자",
    "작업기간",
    "작업 기간",
  ],
  note: ["repair_note", "비고", "메모", "내용", "수선요청내용", "수선내용"],
  title: ["product_title", "title", "상품명", "상품명칭", "제목"],
  vendor: ["vendor_name", "vendor", "외주업체", "외주 업체", "업체"],
  image: ["image", "image_url", "사진", "이미지", "상품이미지", "상품사진"],
  bidDate: ["낙찰일자", "낙찰일시", "예정일시", "scheduled_at", "scheduled_date"],
  customer: ["고객명", "회원사", "company_name", "member_name"],
  progress: [
    "수선 진행 확정",
    "수선진행확정",
    "수선진행여부",
    "수선 진행여부",
    "진행여부",
    "진행 상태",
    "progress",
  ],
};

function isCorruptedHeaderRow(headers) {
  const normalized = (headers || [])
    .map((h) => normalizeHeader(h))
    .filter(Boolean);
  if (!normalized.length) return true;
  const unique = new Set(normalized);
  if (normalized.length >= 5 && unique.size <= 1) return true;
  const hasBarcode = getHeaderIndex(headers, SHEET_COL_CANDIDATES.barcode) >= 0;
  const hasQuote = getHeaderIndex(headers, SHEET_COL_CANDIDATES.quote) >= 0;
  return !(hasBarcode && hasQuote);
}

function toSheetImageFormulaWithBase(imageUrlRaw) {
  return toSheetImageFormula(imageUrlRaw, {
    sheetImageBaseUrl: SHEET_IMAGE_BASE_URL,
  });
}

async function getSheetsClient() {
  if (!sheetsClientPromise) {
    sheetsClientPromise = (async () => {
      const auth = new google.auth.GoogleAuth({
        keyFile: path.join(process.cwd(), "service-account-key.json"),
        scopes: ["https://www.googleapis.com/auth/spreadsheets"],
      });
      const client = await auth.getClient();
      return google.sheets({ version: "v4", auth: client });
    })();
  }
  return sheetsClientPromise;
}

async function resolveTargetSheetAndRows({
  sheets,
  sheetId,
  sheetGid,
  sheetName = "",
  createIfMissing = false,
  fallbackToFirst = true,
}) {
  const book = await sheets.spreadsheets.get({
    spreadsheetId: sheetId,
    fields: "sheets(properties(sheetId,title))",
  });
  const allSheets = Array.isArray(book?.data?.sheets) ? book.data.sheets : [];

  let targetSheet = null;
  const safeSheetName = String(sheetName || "").trim();
  // 탭명이 명시된 경우에는 gid보다 탭명을 우선한다.
  // (진행중/수선완료 분리 동기화 시 반대 탭 삭제에서 오삭제 방지)
  if (safeSheetName) {
    const found = allSheets.find(
      (s) => String(s?.properties?.title || "") === safeSheetName,
    );
    if (found?.properties) targetSheet = found.properties;
  }
  if (!targetSheet && sheetGid && !safeSheetName) {
    const found = allSheets.find(
      (s) => String(s?.properties?.sheetId || "") === String(sheetGid),
    );
    if (found?.properties) targetSheet = found.properties;
  }
  if (!targetSheet && createIfMissing && safeSheetName) {
    const created = await sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        requests: [{ addSheet: { properties: { title: safeSheetName } } }],
      },
    });
    const props = created?.data?.replies?.[0]?.addSheet?.properties || null;
    if (props?.title) targetSheet = props;
  }
  if (!targetSheet && fallbackToFirst && !safeSheetName) {
    targetSheet = allSheets[0]?.properties || null;
  }
  if (!targetSheet?.title) {
    return { notFound: true, error: "시트 탭을 찾을 수 없습니다." };
  }
  const range = `'${targetSheet.title.replace(/'/g, "''")}'!A1:Z2000`;
  const valuesRes = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range,
    valueRenderOption: "FORMULA",
  });
  return {
    targetSheetTitle: targetSheet.title,
    targetSheetId: Number(targetSheet.sheetId),
    rows: valuesRes?.data?.values || [],
  };
}

function findQuoteHeaderInfo(rows) {
  let headerRowIndex = -1;
  let headers = [];
  let barcodeIdx = -1;
  let quoteIdx = -1;
  let etaIdx = -1;
  let noteIdx = -1;
  const scanLimit = Math.min(rows.length, 20);
  for (let i = 0; i < scanLimit; i += 1) {
    const row = rows[i] || [];
    const candidateHeaders = row.map((h) => String(h || "").trim());
    if (!candidateHeaders.some(Boolean)) continue;

    const candidateBarcodeIdx = getHeaderIndex(
      candidateHeaders,
      SHEET_COL_CANDIDATES.barcode,
    );
    const candidateQuoteIdx = getHeaderIndex(
      candidateHeaders,
      SHEET_COL_CANDIDATES.quote,
    );
    if (candidateBarcodeIdx >= 0 && candidateQuoteIdx >= 0) {
      headerRowIndex = i;
      headers = candidateHeaders;
      barcodeIdx = candidateBarcodeIdx;
      quoteIdx = candidateQuoteIdx;
      etaIdx = getHeaderIndex(candidateHeaders, SHEET_COL_CANDIDATES.eta);
      noteIdx = getHeaderIndex(candidateHeaders, SHEET_COL_CANDIDATES.note);
      break;
    }
  }
  return { headerRowIndex, headers, barcodeIdx, quoteIdx, etaIdx, noteIdx };
}

function findBarcodeHeaderInfo(rows) {
  let headerRowIndex = -1;
  let barcodeIdx = -1;
  const scanLimit = Math.min(rows.length, 20);
  for (let i = 0; i < scanLimit; i += 1) {
    const row = rows[i] || [];
    const candidateHeaders = row.map((h) => String(h || "").trim());
    if (!candidateHeaders.some(Boolean)) continue;
    const candidateBarcodeIdx = getHeaderIndex(
      candidateHeaders,
      SHEET_COL_CANDIDATES.barcode,
    );
    if (candidateBarcodeIdx >= 0) {
      headerRowIndex = i;
      barcodeIdx = candidateBarcodeIdx;
      break;
    }
  }
  return { headerRowIndex, barcodeIdx };
}

function parseSheetDateSortTs(value) {
  const raw = String(value || "").trim();
  if (!raw) return Number.MAX_SAFE_INTEGER;
  const directTs = new Date(raw).getTime();
  if (Number.isFinite(directTs)) return directTs;
  const normalized = raw.replace(/\./g, "-").replace(/\//g, "-");
  const m = normalized.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return Number.MAX_SAFE_INTEGER;
  const ts = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Number.isFinite(ts) ? ts : Number.MAX_SAFE_INTEGER;
}

function findVendorSheetHeaderInfo(rows) {
  let headerRowIndex = -1;
  let barcodeIdx = -1;
  let bidDateIdx = -1;
  const scanLimit = Math.min(rows.length, 20);
  for (let i = 0; i < scanLimit; i += 1) {
    const row = rows[i] || [];
    const headers = row.map((h) => String(h || "").trim());
    if (!headers.some(Boolean)) continue;
    const nextBarcodeIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.barcode);
    const nextBidDateIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.bidDate);
    if (nextBarcodeIdx >= 0 && nextBidDateIdx >= 0) {
      headerRowIndex = i;
      barcodeIdx = nextBarcodeIdx;
      bidDateIdx = nextBidDateIdx;
      break;
    }
  }
  return { headerRowIndex, barcodeIdx, bidDateIdx };
}

async function sortVendorSheetRowsByBidDate({
  sheetId,
  sheetGid,
  sheetName,
  fallbackToFirst = true,
}) {
  if (!sheetId) return { ok: false, error: "시트ID가 없습니다." };
  const sheets = await getSheetsClient();
  const resolved = await resolveTargetSheetAndRows({
    sheets,
    sheetId,
    sheetGid,
    sheetName,
    createIfMissing: false,
    fallbackToFirst,
  });
  if (resolved?.notFound) return { ok: true, sorted: false, rowCount: 0 };
  if (resolved.error) return { ok: false, error: resolved.error };

  const rows = Array.isArray(resolved.rows) ? resolved.rows : [];
  if (!rows.length) return { ok: true, sorted: false, rowCount: 0 };

  const { headerRowIndex, barcodeIdx, bidDateIdx } = findVendorSheetHeaderInfo(rows);
  if (headerRowIndex < 0 || barcodeIdx < 0 || bidDateIdx < 0) {
    return { ok: true, sorted: false, rowCount: 0 };
  }

  const headRows = rows.slice(0, headerRowIndex + 1);
  const dataRows = rows.slice(headerRowIndex + 1);
  if (dataRows.length <= 1) return { ok: true, sorted: false, rowCount: dataRows.length };

  const indexed = dataRows.map((row, idx) => ({ row, idx }));
  const sorted = [...indexed].sort((a, b) => {
    const aTs = parseSheetDateSortTs(a.row?.[bidDateIdx]);
    const bTs = parseSheetDateSortTs(b.row?.[bidDateIdx]);
    if (aTs !== bTs) return aTs - bTs;
    const aBarcode = normalizeBarcode(a.row?.[barcodeIdx]);
    const bBarcode = normalizeBarcode(b.row?.[barcodeIdx]);
    if (aBarcode !== bBarcode) return aBarcode.localeCompare(bBarcode);
    return a.idx - b.idx;
  });
  const changed = sorted.some((entry, idx) => entry.idx !== idx);
  if (!changed) return { ok: true, sorted: false, rowCount: dataRows.length };

  const nextRows = [...headRows, ...sorted.map((entry) => entry.row)];
  const width = Math.max(1, ...nextRows.map((row) => (Array.isArray(row) ? row.length : 0)));
  const endCell = `${columnIndexToA1(width - 1)}${nextRows.length}`;
  const safeTitle = String(resolved.targetSheetTitle || "").replace(/'/g, "''");
  await sheets.spreadsheets.values.clear({
    spreadsheetId: sheetId,
    range: `'${safeTitle}'!A1:ZZ5000`,
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `'${safeTitle}'!A1:${endCell}`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: nextRows },
  });
  return { ok: true, sorted: true, rowCount: dataRows.length };
}

async function upsertVendorSheetRow({
  sheetId,
  sheetGid,
  sheetName = "",
  barcode,
  bidDate,
  productTitle,
  customerName,
  repairNote,
  repairAmount,
  workPeriod,
  vendorName,
  productImage,
  progressFlag,
}) {
  if (!sheetId || !barcode) {
    return { error: "시트ID 또는 바코드가 없습니다." };
  }
  const sheets = await getSheetsClient();
  const resolved = await resolveTargetSheetAndRows({
    sheets,
    sheetId,
    sheetGid,
    sheetName,
    createIfMissing: true,
    fallbackToFirst: true,
  });
  if (resolved.error) return { error: resolved.error };

  const title = resolved.targetSheetTitle;
  const rows = Array.isArray(resolved.rows) ? resolved.rows : [];
  const desiredHeaderDefs = [
    { key: "bidDate", label: "낙찰일자", candidates: SHEET_COL_CANDIDATES.bidDate },
    { key: "title", label: "제목", candidates: SHEET_COL_CANDIDATES.title },
    { key: "image", label: "사진", candidates: SHEET_COL_CANDIDATES.image },
    { key: "note", label: "수선요청내용", candidates: SHEET_COL_CANDIDATES.note },
    { key: "customer", label: "고객명", candidates: SHEET_COL_CANDIDATES.customer },
    { key: "vendor", label: "외주 업체", candidates: SHEET_COL_CANDIDATES.vendor },
    { key: "memo", label: "비고", candidates: ["비고", "memo", "note"] },
    { key: "quote", label: "견적", candidates: SHEET_COL_CANDIDATES.quote },
    { key: "eta", label: "작업 기간", candidates: SHEET_COL_CANDIDATES.eta },
    { key: "barcode", label: "내부바코드", candidates: SHEET_COL_CANDIDATES.barcode },
    { key: "progress", label: "수선 진행 확정", candidates: SHEET_COL_CANDIDATES.progress },
  ];

  let originalHeaders = rows[0] ? rows[0].map((v) => String(v || "").trim()) : [];
  let originalDataRows = rows.slice(1);
  if (!originalHeaders.length || isCorruptedHeaderRow(originalHeaders)) {
    originalHeaders = [];
    originalDataRows = [];
  }

  const usedSourceIndexes = new Set();
  const sourceIdxByKey = {};
  for (const def of desiredHeaderDefs) {
    const idx = getHeaderIndex(originalHeaders, def.candidates);
    sourceIdxByKey[def.key] = idx;
    if (idx >= 0) usedSourceIndexes.add(idx);
  }

  const extraSourceIndexes = originalHeaders
    .map((_, idx) => idx)
    .filter((idx) => !usedSourceIndexes.has(idx) && String(originalHeaders[idx] || "").trim());
  const extraHeaders = extraSourceIndexes.map((idx) => String(originalHeaders[idx] || "").trim());

  const headers = [...desiredHeaderDefs.map((d) => d.label), ...extraHeaders];
  const dataRows = originalDataRows.map((row) => {
    const nextRow = Array.from({ length: headers.length }, () => "");
    desiredHeaderDefs.forEach((def, targetIdx) => {
      const sourceIdx = sourceIdxByKey[def.key];
      nextRow[targetIdx] = sourceIdx >= 0 ? row?.[sourceIdx] || "" : "";
    });
    extraSourceIndexes.forEach((sourceIdx, extraIdx) => {
      nextRow[desiredHeaderDefs.length + extraIdx] = row?.[sourceIdx] || "";
    });
    return nextRow;
  });

  const shouldRewriteLayout =
    !originalHeaders.length ||
    originalHeaders.length !== headers.length ||
    headers.some(
      (header, idx) => normalizeHeader(originalHeaders[idx]) !== normalizeHeader(header),
    );
  if (shouldRewriteLayout) {
    await sheets.spreadsheets.values.clear({
      spreadsheetId: sheetId,
      range: `'${title.replace(/'/g, "''")}'!A1:ZZ2000`,
    });
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `'${title.replace(/'/g, "''")}'!A1:${columnIndexToA1(headers.length - 1)}${Math.max(1, dataRows.length + 1)}`,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: [headers, ...dataRows] },
    });
  }

  const bidDateIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.bidDate);
  const barcodeIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.barcode);
  const imageIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.image);
  const titleIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.title);
  const repairNoteIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.note);
  const customerIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.customer);
  const vendorIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.vendor);
  const quoteIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.quote);
  const etaIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.eta);
  const progressIdx = getHeaderIndex(headers, SHEET_COL_CANDIDATES.progress);
  const memoIdx = getHeaderIndex(headers, ["비고", "memo", "note"]);

  const normalizedTarget = normalizeBarcode(barcode);
  const rowOffset = dataRows.findIndex(
    (row) => normalizeBarcode(row?.[barcodeIdx]) === normalizedTarget,
  );

  const rowWidth = headers.length;
  const newRow = rowOffset >= 0 ? [...dataRows[rowOffset]] : Array.from({ length: rowWidth }, () => "");

  if (bidDate && String(bidDate).trim() && bidDateIdx >= 0) {
    newRow[bidDateIdx] = String(bidDate).trim();
  }
  if (barcodeIdx >= 0) newRow[barcodeIdx] = barcode;
  if (productImage && String(productImage).trim() && imageIdx >= 0) {
    const formula = toSheetImageFormulaWithBase(productImage);
    if (formula) newRow[imageIdx] = formula;
  }
  if (titleIdx >= 0) {
    newRow[titleIdx] =
      String(productTitle || "").trim() ||
      String(newRow[titleIdx] || "").trim() ||
      barcode;
  }
  if (customerName && String(customerName).trim() && customerIdx >= 0) {
    newRow[customerIdx] = String(customerName).trim();
  }
  if (repairNoteIdx >= 0) newRow[repairNoteIdx] = repairNote || "";
  if (vendorIdx >= 0) newRow[vendorIdx] = vendorName || "";

  const parsedRepairAmount = toAmount(repairAmount);
  if (quoteIdx >= 0) {
    if (parsedRepairAmount !== null) {
      newRow[quoteIdx] = parsedRepairAmount;
    } else if (!String(newRow[quoteIdx] || "").trim()) {
      newRow[quoteIdx] = "";
    }
  }

  if (etaIdx >= 0) {
    if (workPeriod && String(workPeriod).trim() && !String(newRow[etaIdx] || "").trim()) {
      newRow[etaIdx] = String(workPeriod).trim();
    }
    if (!String(newRow[etaIdx] || "").trim()) newRow[etaIdx] = "";
  }

  if (progressIdx >= 0) {
    if (progressFlag !== undefined && progressFlag !== null && String(progressFlag).trim() !== "") {
      newRow[progressIdx] = String(progressFlag).trim();
    }
  }

  if (memoIdx >= 0) {
    if (!String(newRow[memoIdx] || "").trim()) newRow[memoIdx] = "";
  }

  if (rowOffset >= 0) {
    const rowNo = rowOffset + 2;
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `'${title.replace(/'/g, "''")}'!A${rowNo}:${columnIndexToA1(headers.length - 1)}${rowNo}`,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: [newRow] },
    });
    return { created: false, rowNumber: rowNo };
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `'${title.replace(/'/g, "''")}'!A:${columnIndexToA1(headers.length - 1)}`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [newRow] },
  });
  return { created: true };
}

async function deleteVendorSheetRowsByBarcode({
  sheetId,
  sheetGid,
  sheetName = "",
  fallbackToFirst = true,
  barcode,
}) {
  if (!sheetId || !barcode) {
    return { error: "시트ID 또는 바코드가 없습니다." };
  }
  try {
    const sheets = await getSheetsClient();
    const resolved = await resolveTargetSheetAndRows({
      sheets,
      sheetId,
      sheetGid,
      sheetName,
      createIfMissing: false,
      fallbackToFirst,
    });
    if (resolved?.notFound) return { removed: 0 };
    if (resolved.error) return { error: resolved.error };

    const rows = Array.isArray(resolved.rows) ? resolved.rows : [];
    if (!rows.length) {
      return { removed: 0 };
    }
    const { headerRowIndex, barcodeIdx } = findBarcodeHeaderInfo(rows);
    if (headerRowIndex < 0 || barcodeIdx < 0) {
      return { removed: 0 };
    }

    const normalizedTargetBarcode = normalizeBarcode(barcode);
    const matchedRowNumbers = rows
      .slice(headerRowIndex + 1)
      .map((row, idx) => ({
        row,
        rowNumber: headerRowIndex + 2 + idx,
      }))
      .filter(
        ({ row }) => normalizeBarcode(row?.[barcodeIdx]) === normalizedTargetBarcode,
      )
      .map(({ rowNumber }) => rowNumber)
      .sort((a, b) => b - a);

    if (!matchedRowNumbers.length) {
      return { removed: 0 };
    }

    const requests = matchedRowNumbers.map((rowNumber) => ({
      deleteDimension: {
        range: {
          sheetId: Number(resolved.targetSheetId),
          dimension: "ROWS",
          startIndex: rowNumber - 1,
          endIndex: rowNumber,
        },
      },
    }));

    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: { requests },
    });

    return { removed: matchedRowNumbers.length };
  } catch (error) {
    const raw = error?.response?.data?.error?.message || error?.message;
    return { error: `구글시트 삭제 실패: ${raw || "알 수 없는 오류"}` };
  }
}

async function cleanupVendorSheetRowsByAllowedBarcodes({
  sheetId,
  sheetGid,
  sheetName,
  fallbackToFirst = true,
  allowedBarcodes = [],
}) {
  if (!sheetId) return { ok: false, error: "시트ID가 없습니다." };
  const sheets = await getSheetsClient();
  const resolved = await resolveTargetSheetAndRows({
    sheets,
    sheetId,
    sheetGid,
    sheetName,
    createIfMissing: false,
    fallbackToFirst,
  });
  if (resolved?.notFound) return { ok: true, removed: 0 };
  if (resolved.error) return { ok: false, error: resolved.error };

  const rows = Array.isArray(resolved.rows) ? resolved.rows : [];
  if (!rows.length) return { ok: true, removed: 0 };
  const { headerRowIndex, barcodeIdx } = findBarcodeHeaderInfo(rows);
  if (headerRowIndex < 0 || barcodeIdx < 0) return { ok: true, removed: 0 };

  const allowedSet = new Set(
    (allowedBarcodes || []).map((v) => normalizeBarcode(v)).filter(Boolean),
  );
  const seen = new Set();
  const matchedRowNumbers = [];
  for (let rowNo = rows.length; rowNo >= headerRowIndex + 2; rowNo -= 1) {
    const row = rows[rowNo - 1] || [];
    const key = normalizeBarcode(row?.[barcodeIdx]);
    if (!key) continue;
    if (!allowedSet.has(key) || seen.has(key)) {
      matchedRowNumbers.push(rowNo);
      continue;
    }
    seen.add(key);
  }
  if (!matchedRowNumbers.length) return { ok: true, removed: 0 };

  const requests = matchedRowNumbers.map((rowNumber) => ({
    deleteDimension: {
      range: {
        sheetId: Number(resolved.targetSheetId),
        dimension: "ROWS",
        startIndex: rowNumber - 1,
        endIndex: rowNumber,
      },
    },
  }));
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: { requests },
  });
  return { ok: true, removed: matchedRowNumbers.length };
}

async function fetchVendorSheetQuote({
  sheetId,
  sheetGid,
  sheetName = "",
  fallbackToFirst = true,
  barcode,
}) {
  if (!sheetId || !barcode) {
    return { error: "시트ID 또는 바코드가 없습니다." };
  }
  try {
    const sheets = await getSheetsClient();
    const resolved = await resolveTargetSheetAndRows({
      sheets,
      sheetId,
      sheetGid,
      sheetName,
      createIfMissing: false,
      fallbackToFirst,
    });
    if (resolved.error) return { error: resolved.error };
    const rows = Array.isArray(resolved.rows) ? resolved.rows : [];
    if (!rows.length) {
      return { error: "시트 데이터가 비어 있습니다." };
    }

    const { headerRowIndex, barcodeIdx, quoteIdx, etaIdx, noteIdx } = findQuoteHeaderInfo(rows);
    if (headerRowIndex < 0 || barcodeIdx < 0 || quoteIdx < 0) {
      const preview = rows
        .slice(0, 3)
        .map((r, idx) => `R${idx + 1}: ${(r || []).slice(0, 6).join(" | ")}`)
        .join(" / ");
      return {
        error:
          "시트 헤더를 찾지 못했습니다. 필수 컬럼: [내부바코드/바코드] + [견적금액/수선금액]. " +
          (preview ? `현재 상단행: ${preview}` : ""),
      };
    }

    const normalizedTargetBarcode = normalizeBarcode(barcode);
    const dataRows = rows.slice(headerRowIndex + 1);
    const matchedRows = dataRows
      .map((row, idx) => ({
        row,
        rowNumber: headerRowIndex + 2 + idx,
      }))
      .filter(({ row }) => {
        const rowBarcode = normalizeBarcode(row?.[barcodeIdx]);
        return rowBarcode && rowBarcode === normalizedTargetBarcode;
      });

    if (!matchedRows.length) {
      const samples = dataRows
        .map((row) => normalizeBarcode(row?.[barcodeIdx]))
        .filter(Boolean)
        .slice(0, 5);
      return {
        error:
          `시트에서 바코드 [${barcode}] 행을 찾지 못했습니다.` +
          (samples.length ? ` (시트 바코드 예시: ${samples.join(", ")})` : ""),
      };
    }

    // 같은 바코드가 여러 줄이면 "견적이 있는 최신 행"을 우선 사용
    const rowsFromLatest = [...matchedRows].reverse();
    const picked =
      rowsFromLatest.find(({ row }) => toAmount(row?.[quoteIdx]) !== null) ||
      rowsFromLatest[0];

    return {
      quoteAmountRaw: picked?.row?.[quoteIdx],
      etaRaw: etaIdx >= 0 ? picked?.row?.[etaIdx] : null,
      noteRaw: noteIdx >= 0 ? picked?.row?.[noteIdx] : null,
      matchedCount: matchedRows.length,
      pickedRowNumber: picked?.rowNumber || null,
    };
  } catch (error) {
    const raw = error?.response?.data?.error?.message || error?.message;
    return {
      error: `구글시트 조회 실패: ${raw || "알 수 없는 오류"}`,
    };
  }
}

async function ensureGoogleSheetTab({
  sheets,
  spreadsheetId,
  sheetGid,
  sheetName,
  createIfMissing = false,
}) {
  const safeSheetName = String(sheetName || "").trim();
  const book = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: "sheets(properties(sheetId,title,index))",
  });
  const allSheets = Array.isArray(book?.data?.sheets) ? book.data.sheets : [];

  let found = null;
  if (sheetGid) {
    found =
      allSheets.find(
        (sheet) => String(sheet?.properties?.sheetId || "") === String(sheetGid),
      ) || null;
  }
  if (!found && safeSheetName) {
    found =
      allSheets.find((sheet) => sheet?.properties?.title === safeSheetName) ||
      null;
  }
  if (!found && createIfMissing && safeSheetName) {
    const createRes = await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            addSheet: {
              properties: { title: safeSheetName },
            },
          },
        ],
      },
    });
    const created = createRes?.data?.replies?.[0]?.addSheet?.properties || null;
    if (created?.title) {
      return { title: created.title, sheetId: created.sheetId };
    }
  }
  if (!found) {
    found = allSheets[0] || null;
  }
  if (!found?.properties?.title) {
    return { error: "사용 가능한 시트 탭을 찾지 못했습니다." };
  }
  return {
    title: found.properties.title,
    sheetId: found.properties.sheetId,
  };
}

module.exports = {
  SHEET_COL_CANDIDATES,
  SHEET_IMAGE_BASE_URL,
  getSheetsClient,
  isCorruptedHeaderRow,
  resolveTargetSheetAndRows,
  ensureGoogleSheetTab,
  sortVendorSheetRowsByBidDate,
  upsertVendorSheetRow,
  deleteVendorSheetRowsByBarcode,
  cleanupVendorSheetRowsByAllowedBarcodes,
  fetchVendorSheetQuote,
};

