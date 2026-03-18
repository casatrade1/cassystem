#!/usr/bin/env node
/**
 * crawled_items 재번역 스크립트 (auc_num=5 전용)
 *
 * 처리 규칙:
 * - title: original_title(일본어 포함 시)를 영어로 번역해서 저장
 * - brand: brand(일본어 포함 시)를 영어로 번역해서 저장
 *
 * 사용 예시:
 *   node server/scripts/retranslate-missing-crawled-items.js --dry-run
 *   node server/scripts/retranslate-missing-crawled-items.js --limit=500 --batch-size=50
 */
const { pool } = require("../utils/DB");
const translator = require("../utils/translator");

const DEFAULT_LIMIT = 300;
const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_MAX_TEXT_BYTES = 9000;
const JP_REGEX_SQL = "[ぁ-んァ-ヶ一-龯々〆〤]";
const JP_REGEX_JS = /[ぁ-んァ-ヶ一-龯々〆〤]/;
const TARGET_FIELDS = ["title", "brand"];

function parseArgs(argv) {
  const options = {
    dryRun: false,
    limit: DEFAULT_LIMIT,
    batchSize: DEFAULT_BATCH_SIZE,
    fromId: 0,
    maxTextBytes: DEFAULT_MAX_TEXT_BYTES,
  };

  for (const arg of argv) {
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg.startsWith("--limit=")) {
      options.limit = Number(arg.split("=")[1]) || DEFAULT_LIMIT;
      continue;
    }
    if (arg.startsWith("--batch-size=")) {
      options.batchSize = Number(arg.split("=")[1]) || DEFAULT_BATCH_SIZE;
      continue;
    }
    if (arg.startsWith("--from-id=")) {
      options.fromId = Number(arg.split("=")[1]) || 0;
      continue;
    }
    if (arg.startsWith("--max-text-bytes=")) {
      options.maxTextBytes =
        Number(arg.split("=")[1]) || DEFAULT_MAX_TEXT_BYTES;
      continue;
    }
  }

  if (options.limit < 1) options.limit = DEFAULT_LIMIT;
  if (options.batchSize < 1) options.batchSize = DEFAULT_BATCH_SIZE;
  if (options.fromId < 0) options.fromId = 0;
  if (options.maxTextBytes < 1000) options.maxTextBytes = DEFAULT_MAX_TEXT_BYTES;

  return options;
}

function buildSelectQuery(options, fetchSize) {
  const params = [options.fromId, "5", JP_REGEX_SQL, JP_REGEX_SQL];
  const whereParts = [
    "id > ?",
    "auc_num = ?",
    "scheduled_date > NOW()",
    "(original_title REGEXP ? OR brand REGEXP ?)",
  ];

  params.push(fetchSize);

  const sql = `
    SELECT id, item_id, auc_num, scheduled_date, brand, title, original_title
    FROM crawled_items
    WHERE ${whereParts.join(" AND ")}
    ORDER BY id ASC
    LIMIT ?
  `;

  return { sql, params };
}

async function translateField(text, maxTextBytes) {
  if (!text || typeof text !== "string") return { translated: text, skipped: true };
  if (!JP_REGEX_JS.test(text)) return { translated: text, skipped: true };

  const source = text.trim();
  if (!source) return { translated: text, skipped: true };

  if (Buffer.byteLength(source, "utf8") > maxTextBytes) {
    return { translated: text, skipped: true, tooLong: true };
  }

  const translated = await translator.translate(source);
  return { translated, skipped: false };
}

async function run() {
  const options = parseArgs(process.argv.slice(2));
  const stats = {
    scannedRows: 0,
    updatedRows: 0,
    translatedFields: 0,
    skippedFields: 0,
    tooLongFields: 0,
    failedFields: 0,
  };

  console.log("[retranslate] options:", options);

  let lastId = options.fromId;
  let remaining = options.limit;

  while (remaining > 0) {
    const fetchSize = Math.min(options.batchSize, remaining);
    const { sql, params } = buildSelectQuery(
      { ...options, fromId: lastId },
      fetchSize,
    );
    const [rows] = await pool.query(sql, params);

    if (rows.length === 0) {
      break;
    }

    for (const row of rows) {
      stats.scannedRows += 1;
      lastId = row.id;

      const updates = {};
      for (const field of TARGET_FIELDS) {
        const sourceText = field === "title" ? row.original_title : row.brand;
        const original = row[field];
        if (!sourceText) {
          stats.skippedFields += 1;
          continue;
        }
        if (!original) {
          // title/brand가 비어있어도 source가 있으면 번역 시도
        }

        try {
          const { translated, skipped, tooLong } = await translateField(
            sourceText,
            options.maxTextBytes,
          );

          if (tooLong) {
            stats.tooLongFields += 1;
            continue;
          }

          if (skipped) {
            stats.skippedFields += 1;
            continue;
          }

          if (translated && translated !== original) {
            updates[field] = translated;
            stats.translatedFields += 1;
          } else {
            stats.skippedFields += 1;
          }
        } catch (error) {
          stats.failedFields += 1;
          console.error(
            `[retranslate] field translate failed id=${row.id} item_id=${row.item_id} field=${field}:`,
            error?.message || error,
          );
        }
      }

      const updateFields = Object.keys(updates);
      if (updateFields.length === 0) {
        continue;
      }

      if (options.dryRun) {
        console.log(
          `[dry-run] id=${row.id} item_id=${row.item_id} fields=${updateFields.join(",")}`,
        );
        stats.updatedRows += 1;
        continue;
      }

      const setClause = updateFields.map((f) => `${f} = ?`).join(", ");
      const values = updateFields.map((f) => updates[f]);
      values.push(row.id);

      await pool.query(
        `UPDATE crawled_items SET ${setClause} WHERE id = ?`,
        values,
      );
      stats.updatedRows += 1;
      console.log(
        `[updated] id=${row.id} item_id=${row.item_id} fields=${updateFields.join(",")}`,
      );
    }

    remaining = options.limit - stats.scannedRows;
  }

  console.log("[retranslate] done");
  console.table(stats);
}

run()
  .then(async () => {
    try {
      await pool.end();
    } catch (_) {}
    process.exit(0);
  })
  .catch(async (error) => {
    console.error("[retranslate] failed:", error);
    try {
      await pool.end();
    } catch (_) {}
    process.exit(1);
  });
