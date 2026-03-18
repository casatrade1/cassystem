async function getItemByIdForUpdate(conn, itemId) {
  const [rows] = await conn.query(
    `
    SELECT
      id,
      internal_barcode,
      external_barcode,
      current_location_code,
      current_status,
      source_bid_type,
      source_bid_id,
      source_item_id
    FROM wms_items
    WHERE id = ?
    LIMIT 1
    FOR UPDATE
    `,
    [itemId],
  );
  return rows[0] || null;
}

module.exports = {
  getItemByIdForUpdate,
};

