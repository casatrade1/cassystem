const express = require("express");
const router = express.Router();

const {
  pool,
  isAdmin,
  ensureTables,
  triggerBoardBackfill,
  reconcileDoneCasesToRepairDoneZone,
} = require("./shared");

router.get("/board", isAdmin, async (req, res) => {
  try {
    await ensureTables();
    triggerBoardBackfill().catch(() => {});
    await reconcileDoneCasesToRepairDoneZone();
    const [locations] = await pool.query(
      `
      SELECT code, name, sort_order
      FROM wms_locations
      WHERE is_active = 1
        AND code <> 'INBOUND_ZONE'
      ORDER BY sort_order ASC
      `,
    );

    const [counts] = await pool.query(
      `
      SELECT i.current_location_code AS code, COUNT(DISTINCT i.id) AS cnt
      FROM wms_items i
      WHERE i.current_status <> 'COMPLETED'
        AND (
          NULLIF(TRIM(i.internal_barcode), '') IS NOT NULL
          OR NULLIF(TRIM(i.external_barcode), '') IS NOT NULL
        )
        AND CHAR_LENGTH(
          COALESCE(
            NULLIF(TRIM(i.internal_barcode), ''),
            NULLIF(TRIM(i.external_barcode), '')
          )
        ) >= 6
        AND COALESCE(
          NULLIF(TRIM(i.internal_barcode), ''),
          NULLIF(TRIM(i.external_barcode), '')
        ) REGEXP '[0-9]'
      GROUP BY i.current_location_code
      `,
    );

    const [recent] = await pool.query(
      `
      SELECT
        i.id,
        i.item_uid,
        i.member_name,
        i.auction_source,
        i.auction_lot_no,
        i.external_barcode,
        i.internal_barcode,
        COALESCE(
          NULLIF(i.source_bid_type, ''),
          CASE
            WHEN d.id IS NOT NULL THEN 'direct'
            WHEN l.id IS NOT NULL THEN 'live'
            ELSE NULL
          END
        ) AS source_bid_type,
        COALESCE(i.source_bid_id, d.id, l.id) AS source_bid_id,
        i.source_item_id,
        i.current_status,
        i.current_location_code,
        i.updated_at,
        (
          SELECT MIN(se.created_at)
          FROM wms_scan_events se
          WHERE se.item_id = i.id
            AND se.to_location_code IN ('DOMESTIC_ARRIVAL_ZONE', 'INBOUND_ZONE')
        ) AS domestic_arrived_at,
        (
          SELECT MIN(se.created_at)
          FROM wms_scan_events se
          WHERE se.item_id = i.id
            AND se.to_location_code IN (
              'REPAIR_TEAM_CHECK_ZONE',
              'REPAIR_ZONE',
              'INTERNAL_REPAIR_ZONE',
              'EXTERNAL_REPAIR_ZONE',
              'REPAIR_DONE_ZONE'
            )
        ) AS processing_started_at,
        (
          SELECT MAX(se.created_at)
          FROM wms_scan_events se
          WHERE se.item_id = i.id
        ) AS last_scan_at,
        COALESCE(
          NULLIF(TRIM(ci.image), ''),
          CASE
            WHEN JSON_VALID(ci.additional_images) THEN
              NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ci.additional_images, '$[0]'))), '')
            ELSE NULL
          END,
          ''
        ) AS product_image,
        COALESCE(ci.original_title, ci.title) AS product_title,
        COALESCE(u.company_name, i.member_name) AS company_name,
        CASE
          WHEN JSON_VALID(ci.additional_info)
          THEN NULLIF(JSON_UNQUOTE(JSON_EXTRACT(ci.additional_info, '$.itemNo')), '')
          ELSE NULL
        END AS product_item_no,
        COALESCE(ci.auc_num, i.auction_lot_no) AS auc_num
      FROM wms_items i
      LEFT JOIN direct_bids d
        ON i.source_bid_type = 'direct'
       AND i.source_bid_id = d.id
      LEFT JOIN live_bids l
        ON i.source_bid_type = 'live'
       AND i.source_bid_id = l.id
      LEFT JOIN crawled_items ci
        ON CONVERT(ci.item_id USING utf8mb4) =
           CONVERT(COALESCE(i.source_item_id, d.item_id, l.item_id) USING utf8mb4)
      LEFT JOIN users u
        ON u.id = COALESCE(d.user_id, l.user_id)
      WHERE i.current_status <> 'COMPLETED'
        AND (
          NULLIF(TRIM(i.internal_barcode), '') IS NOT NULL
          OR NULLIF(TRIM(i.external_barcode), '') IS NOT NULL
        )
        AND CHAR_LENGTH(
          COALESCE(
            NULLIF(TRIM(i.internal_barcode), ''),
            NULLIF(TRIM(i.external_barcode), '')
          )
        ) >= 6
        AND COALESCE(
          NULLIF(TRIM(i.internal_barcode), ''),
          NULLIF(TRIM(i.external_barcode), '')
        ) REGEXP '[0-9]'
      ORDER BY i.updated_at DESC
      LIMIT 200
      `,
    );

    const countMap = {};
    for (const row of counts) countMap[row.code] = Number(row.cnt);

    const board = locations.map((loc) => ({
      ...loc,
      count: countMap[loc.code] || 0,
    }));

    res.json({ ok: true, board, items: recent });
  } catch (error) {
    console.error("WMS board error:", error);
    res.status(500).json({ ok: false, message: error.message });
  }
});

module.exports = router;

