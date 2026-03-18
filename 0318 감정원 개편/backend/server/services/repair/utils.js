function toAmount(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const compact = String(value).trim().replace(/[,\s]/g, "");
  if (!compact) return null;
  const matched = compact.match(/-?\d+(?:\.\d+)?/);
  if (!matched?.[0]) return null;
  const numeric = Number(matched[0]);
  return Number.isFinite(numeric) ? numeric : null;
}

function formatMonthDayKR(dt) {
  if (!dt) return "";
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return String(dt);
  return `${d.getMonth() + 1}.${d.getDate()}`;
}

function formatDateForSheet(dt) {
  if (!dt) return "";
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return String(dt);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

const LEADING_ITEM_CODE_RE =
  /^(?:\(\s*\d+(?:[_-]\d+)+\s*\)|\[\s*\d+(?:[_-]\d+)+\s*\]|\d+(?:[_-]\d+)+)\s*/;

function sanitizeProductTitle(title) {
  let value = String(title || "").trim();
  while (true) {
    const next = value.replace(LEADING_ITEM_CODE_RE, "").trim();
    if (next === value) break;
    value = next;
  }
  return value || "상품명 미확인";
}

function buildProposalText({
  companyName,
  productTitle,
  repairNote,
  repairAmount,
  repairEta,
  scheduledAt,
}) {
  const safeCompany = companyName || "회원사 미확인";
  const safeDate = formatMonthDayKR(scheduledAt) || "(날짜 미확인)";
  const safeTitle = sanitizeProductTitle(productTitle);
  const safeNote = repairNote || "(수선내용 입력 필요)";
  const safeAmount =
    repairAmount != null
      ? `${Number(repairAmount).toLocaleString()}원 (vat 별도)`
      : "(금액 입력 필요)";
  const safeEta = String(repairEta || "").trim() || "(소요기간 입력 필요)";

  return [
    `${safeCompany}`,
    `안녕하세요, ${safeDate} 일 낙찰 상품 중`,
    "",
    `${safeTitle}`,
    "",
    "수선내용 :",
    `${safeNote}`,
    "",
    "소요기간 :",
    `${safeEta}`,
    "",
    "수선금액 :",
    `${safeAmount}`,
    "",
    "진행 여부 회신 부탁드립니다.",
    "감사합니다.",
  ].join("\n");
}

function parseGoogleSheetLink(sheetUrlRaw) {
  const sheetUrl = String(sheetUrlRaw || "").trim();
  if (!sheetUrl) return { sheetUrl: null, sheetId: null, sheetGid: null };
  const idMatch = sheetUrl.match(/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  const gidMatch = sheetUrl.match(/[?&#]gid=([0-9]+)/);
  return {
    sheetUrl,
    sheetId: idMatch?.[1] || null,
    sheetGid: gidMatch?.[1] || null,
  };
}

function normalizeHeader(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[_-]/g, "");
}

function getHeaderIndex(headers, candidates) {
  const normalizedCandidates = new Set(candidates.map((c) => normalizeHeader(c)));
  return headers.findIndex((header) =>
    normalizedCandidates.has(normalizeHeader(header)),
  );
}

function getHeaderIndexes(headers, candidates) {
  const normalizedCandidates = new Set(candidates.map((c) => normalizeHeader(c)));
  return headers.reduce((acc, header, idx) => {
    if (normalizedCandidates.has(normalizeHeader(header))) acc.push(idx);
    return acc;
  }, []);
}

function normalizeBarcode(value) {
  return String(value || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/^'+/, "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
}

function extractFirstImageValue(rawValue) {
  const text = String(rawValue || "").trim();
  if (!text) return "";

  if (/^=IMAGE\s*\(/i.test(text)) {
    return text;
  }

  if (text.startsWith("[") || text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        const first = parsed.find(
          (entry) => typeof entry === "string" && entry.trim(),
        );
        if (first) return first.trim();
      } else if (parsed && typeof parsed === "object") {
        const candidates = [
          parsed.image,
          parsed.url,
          parsed.src,
          parsed.path,
        ].filter((entry) => typeof entry === "string" && entry.trim());
        if (candidates.length > 0) return candidates[0].trim();
      }
    } catch (_) {}
  }

  return text;
}

function toSheetImageFormula(imageUrlRaw, { sheetImageBaseUrl }) {
  const raw = extractFirstImageValue(imageUrlRaw);
  if (!raw) return "";
  if (/^=IMAGE\s*\(/i.test(raw)) return raw;

  const base = sheetImageBaseUrl || "https://casastrade.com";
  let absoluteUrl = raw;
  if (/^https?:\/\//i.test(raw)) {
    absoluteUrl = raw;
  } else if (raw.startsWith("//")) {
    absoluteUrl = `https:${raw}`;
  } else if (raw.startsWith("/")) {
    absoluteUrl = `${base}${raw}`;
  } else {
    absoluteUrl = `${base}/${raw.replace(/^\/+/, "")}`;
  }

  let targetUrl = absoluteUrl;
  // Google Sheets가 일부 WEBP를 렌더링하지 못하는 경우가 있어 JPG 변환 프록시를 사용한다.
  if (/\.webp(?:[?#].*)?$/i.test(absoluteUrl)) {
    const stripped = absoluteUrl.replace(/^https?:\/\//i, "");
    targetUrl = `https://images.weserv.nl/?url=${encodeURIComponent(stripped)}&output=jpg`;
  }

  const safeUrl = targetUrl.replace(/"/g, '""');
  return `=IMAGE("${safeUrl}")`;
}

function columnIndexToA1(idx) {
  let num = Number(idx) + 1;
  let out = "";
  while (num > 0) {
    const rem = (num - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    num = Math.floor((num - 1) / 26);
  }
  return out || "A";
}

module.exports = {
  toAmount,
  formatMonthDayKR,
  formatDateForSheet,
  sanitizeProductTitle,
  buildProposalText,
  parseGoogleSheetLink,
  normalizeHeader,
  getHeaderIndex,
  getHeaderIndexes,
  normalizeBarcode,
  extractFirstImageValue,
  toSheetImageFormula,
  columnIndexToA1,
};

