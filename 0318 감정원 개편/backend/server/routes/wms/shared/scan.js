const { statusByLocation } = require("./locations");
const { inferAuctionSource } = require("./bidRequest");
const { getTableColumns } = require("./schema");

function isLikelyItemBarcode(barcode) {
  const text = String(barcode || "").trim();
  if (!text) return false;
  const upper = text.toUpperCase();
  if (upper.startsWith("ZONE:") || upper.startsWith("Z:")) return false;
  if (/^(DAZ|RTC|AUT|IRP|ERP|RDN|HLD|OBD)$/.test(upper)) return false;
  if (text.length < 6) return false;
  if (!/[0-9]/.test(text)) return false;
  return true;
}

async function findCrawledItemByScannedCode(conn, scannedCode) {
  const cols = await getTableColumns(conn, "crawled_items");
  const candidates = [
    "item_id",
    "auc_num",
    "barcode",
    "external_barcode",
    "lot_no",
    "lot_number",
    "original_item_id",
  ].filter((c) => cols.has(c));

  if (!candidates.length) return null;

  const where = candidates.map((c) => `\`${c}\` = ?`).join(" OR ");
  const params = candidates.map(() => scannedCode);
  const orderBy = cols.has("updated_at")
    ? "ORDER BY updated_at DESC"
    : cols.has("created_at")
      ? "ORDER BY created_at DESC"
      : cols.has("id")
        ? "ORDER BY id DESC"
        : "";
  const [rows] = await conn.query(
    `
    SELECT *
    FROM crawled_items
    WHERE ${where}
    ${orderBy}
    LIMIT 1
    `,
    params,
  );
  return rows[0] || null;
}

async function findOwnerByItemId(conn, itemId) {
  const liveCols = await getTableColumns(conn, "live_bids");
  const directCols = await getTableColumns(conn, "direct_bids");
  const liveOrderBy = liveCols.has("updated_at")
    ? "ORDER BY updated_at DESC"
    : liveCols.has("created_at")
      ? "ORDER BY created_at DESC"
      : liveCols.has("id")
        ? "ORDER BY id DESC"
        : "";
  const directOrderBy = directCols.has("updated_at")
    ? "ORDER BY updated_at DESC"
    : directCols.has("created_at")
      ? "ORDER BY created_at DESC"
      : directCols.has("id")
        ? "ORDER BY id DESC"
        : "";
  const [liveRows] = await conn.query(
    `
    SELECT user_id,
           ${liveCols.has("updated_at") ? "updated_at" : "NULL AS updated_at"}
    FROM live_bids
    WHERE item_id = ?
    ${liveOrderBy}
    LIMIT 1
    `,
    [itemId],
  );
  const [directRows] = await conn.query(
    `
    SELECT user_id,
           ${directCols.has("updated_at") ? "updated_at" : "NULL AS updated_at"}
    FROM direct_bids
    WHERE item_id = ?
    ${directOrderBy}
    LIMIT 1
    `,
    [itemId],
  );

  const winner = [liveRows[0], directRows[0]]
    .filter(Boolean)
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))[0];

  if (!winner?.user_id) return null;

  const [users] = await conn.query(
    `
    SELECT id, company_name, login_id
    FROM users
    WHERE id = ?
    LIMIT 1
    `,
    [winner.user_id],
  );
  return users[0] || null;
}

async function autoCreateItemByScan(conn, scannedCode, toLocationCode) {
  const crawled = await findCrawledItemByScannedCode(conn, scannedCode);
  const owner = crawled?.item_id
    ? await findOwnerByItemId(conn, crawled.item_id)
    : null;

  const uid = `WMS-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const requestType = 0;
  const status = statusByLocation(toLocationCode, requestType);

  const metadata = {
    autoCreated: true,
    sourceMatched: Boolean(crawled),
    crawledItemId: crawled?.item_id || null,
    crawledAucNum: crawled?.auc_num || null,
  };

  const [inserted] = await conn.query(
    `
    INSERT INTO wms_items (
      item_uid, member_name, auction_source, auction_lot_no,
      external_barcode, internal_barcode, request_type,
      current_status, current_location_code, metadata_text
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      uid,
      owner?.company_name || owner?.login_id || null,
      inferAuctionSource(crawled),
      crawled?.auc_num || null,
      scannedCode,
      null,
      requestType,
      status,
      toLocationCode,
      JSON.stringify(metadata),
    ],
  );

  const [rows] = await conn.query(`SELECT * FROM wms_items WHERE id = ?`, [
    inserted.insertId,
  ]);
  return rows[0];
}

module.exports = {
  isLikelyItemBarcode,
  autoCreateItemByScan,
};

