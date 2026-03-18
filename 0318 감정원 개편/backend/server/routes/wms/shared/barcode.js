function formatDatePart(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${String(now.getFullYear()).slice(-2)}${String(
      now.getMonth() + 1,
    ).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  }
  return `${String(d.getFullYear()).slice(-2)}${String(
    d.getMonth() + 1,
  ).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

function normalizeAuctionCode(aucNum) {
  const raw = String(aucNum || "00")
    .replace(/[^0-9A-Za-z]/g, "")
    .toUpperCase();
  return (raw || "00").slice(0, 3);
}

function normalizeItemCode(itemId) {
  return String(itemId || "")
    .trim()
    .replace(/\s+/g, "");
}

async function generateLegacyInternalBarcode(conn, prefix) {
  const [rows] = await conn.query(
    `
    SELECT internal_barcode
    FROM wms_items
    WHERE internal_barcode LIKE ?
    `,
    [`${prefix}-%`],
  );

  let maxSeq = 0;
  for (const row of rows) {
    const code = row.internal_barcode || "";
    const seq = Number(code.split("-").pop());
    if (!Number.isNaN(seq)) maxSeq = Math.max(maxSeq, seq);
  }

  const nextSeq = String(maxSeq + 1).padStart(4, "0");
  return `${prefix}-${nextSeq}`;
}

async function generateInternalBarcode(conn, scheduledDate, aucNum, itemId) {
  const datePart = formatDatePart(scheduledDate);
  const aucPart = normalizeAuctionCode(aucNum);
  const prefix = `CB-${datePart}-${aucPart}`;
  const itemPart = normalizeItemCode(itemId);
  if (itemPart) {
    return `${prefix}-${itemPart}`;
  }
  return generateLegacyInternalBarcode(conn, prefix);
}

function sourceByAuctionNum(aucNum) {
  const key = String(aucNum || "");
  if (key === "1") return "ecoring";
  if (key === "2") return "oaknet";
  if (key === "4") return "mekiki";
  return `auc-${key || "unknown"}`;
}

function toMysqlDatetime(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

module.exports = {
  generateInternalBarcode,
  sourceByAuctionNum,
  toMysqlDatetime,
};
