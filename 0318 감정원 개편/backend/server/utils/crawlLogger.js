const { pool } = require("./DB");

let ensureTablePromise = null;

function toSafeInt(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function detectSourceType(source) {
  if (!source || typeof source !== "string") {
    return "api";
  }
  const trimmed = source.trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return "url";
  }
  return "api";
}

function getCrawlerEndpoint(crawler) {
  const candidates = [
    crawler?.config?.searchUrl,
    crawler?.config?.apiUrl,
    crawler?.config?.previewItemsApiUrl,
    crawler?.config?.marketPriceApiUrl,
    crawler?.config?.detailItemApiUrl,
    crawler?.config?.baseUrl,
    crawler?.searchUrl,
    crawler?.apiUrl,
    crawler?.baseUrl,
  ];

  const endpoint = candidates.find(
    (value) => typeof value === "string" && value,
  );
  return endpoint || null;
}

function deriveBaseFromUrl(url) {
  if (!url || typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch (_) {
    return null;
  }
}

function getCrawlerSource(crawler) {
  const explicitBase =
    crawler?.config?.baseUrl ||
    crawler?.baseUrl ||
    deriveBaseFromUrl(getCrawlerEndpoint(crawler));

  return explicitBase || null;
}

function getCrawlerSourceInfo(crawler) {
  const endpoint = getCrawlerEndpoint(crawler);
  const source = getCrawlerSource(crawler);
  return { source, endpoint };
}

async function ensureCrawlLogTable() {
  if (!ensureTablePromise) {
    ensureTablePromise = pool
      .query(
        `
        CREATE TABLE IF NOT EXISTS crawl_log (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          action_type VARCHAR(20) NOT NULL,
          auction_num INT NULL,
          auction_name VARCHAR(100) NULL,
          item_id VARCHAR(120) NULL,
          source_type VARCHAR(10) NOT NULL,
          source TEXT NULL,
          endpoint TEXT NULL,
          item_count INT NOT NULL DEFAULT 0,
          success TINYINT(1) NOT NULL DEFAULT 1,
          message TEXT NULL,
          error_message TEXT NULL,
          meta_json JSON NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_crawl_log_created_at (created_at),
          KEY idx_crawl_log_action_type (action_type),
          KEY idx_crawl_log_auction_num (auction_num),
          KEY idx_crawl_log_item_id (item_id),
          KEY idx_crawl_log_success (success)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `,
      )
      .then(async () => {
        const [auctionNumCol] = await pool.query(
          "SHOW COLUMNS FROM crawl_log LIKE 'auction_num'",
        );
        if (!auctionNumCol.length) {
          await pool.query(
            "ALTER TABLE crawl_log ADD COLUMN auction_num INT NULL AFTER action_type",
          );
        }

        const [auctionNameCol] = await pool.query(
          "SHOW COLUMNS FROM crawl_log LIKE 'auction_name'",
        );
        if (!auctionNameCol.length) {
          await pool.query(
            "ALTER TABLE crawl_log ADD COLUMN auction_name VARCHAR(100) NULL AFTER auction_num",
          );
        }

        const [itemIdCol] = await pool.query(
          "SHOW COLUMNS FROM crawl_log LIKE 'item_id'",
        );
        if (!itemIdCol.length) {
          await pool.query(
            "ALTER TABLE crawl_log ADD COLUMN item_id VARCHAR(120) NULL AFTER auction_name",
          );
        }

        const [endpointCol] = await pool.query(
          "SHOW COLUMNS FROM crawl_log LIKE 'endpoint'",
        );
        if (!endpointCol.length) {
          await pool.query(
            "ALTER TABLE crawl_log ADD COLUMN endpoint TEXT NULL AFTER source",
          );
        }
      })
      .catch((error) => {
        ensureTablePromise = null;
        throw error;
      });
  }

  return ensureTablePromise;
}

async function logCrawlAction({
  actionType,
  auctionNum = null,
  auctionName = null,
  itemId = null,
  sourceType,
  source,
  endpoint = null,
  itemCount = 0,
  success = true,
  message = null,
  errorMessage = null,
  meta = null,
  connection = null,
}) {
  if (!actionType) return;

  try {
    await ensureCrawlLogTable();

    const db = connection || pool;
    const resolvedSourceType = sourceType || detectSourceType(source);
    const serializedMeta =
      meta && typeof meta === "object" ? JSON.stringify(meta) : null;

    await db.query(
      `
      INSERT INTO crawl_log (
        action_type,
        auction_num,
        auction_name,
        item_id,
        source_type,
        source,
        endpoint,
        item_count,
        success,
        message,
        error_message,
        meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        String(actionType).slice(0, 20),
        auctionNum === null || auctionNum === undefined ? null : toSafeInt(auctionNum, null),
        auctionName ? String(auctionName).slice(0, 100) : null,
        itemId ? String(itemId).slice(0, 120) : null,
        String(resolvedSourceType).slice(0, 10),
        source || null,
        endpoint || null,
        toSafeInt(itemCount, 0),
        success ? 1 : 0,
        message || null,
        errorMessage || null,
        serializedMeta,
      ],
    );
  } catch (error) {
    console.error("[crawl_log] failed to write log:", error.message);
  }
}

module.exports = {
  ensureCrawlLogTable,
  logCrawlAction,
  getCrawlerSource,
  getCrawlerEndpoint,
  getCrawlerSourceInfo,
  detectSourceType,
};
