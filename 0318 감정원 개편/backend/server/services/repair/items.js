async function fetchRepairItemWithMeta(conn, itemId) {
  const [rows] = await conn.query(
    `
    SELECT
      i.id,
      i.member_name,
      i.internal_barcode,
      i.external_barcode,
      i.current_location_code,
      i.current_status,
      i.source_bid_type,
      i.source_bid_id,
      i.source_item_id,
      i.source_scheduled_date,
      COALESCE(ci.original_scheduled_date, ci.scheduled_date, i.source_scheduled_date) AS scheduled_at,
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
      COALESCE(u.company_name, i.member_name) AS company_name
    FROM wms_items i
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
    WHERE i.id = ?
    LIMIT 1
    `,
    [itemId],
  );
  return rows[0] || null;
}

module.exports = {
  fetchRepairItemWithMeta,
};

