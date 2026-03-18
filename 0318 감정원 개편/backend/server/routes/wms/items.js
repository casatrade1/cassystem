const express = require("express");
const router = express.Router();

const {
  pool,
  isAdmin,
  ensureTables,
  normalizeLocationCode,
  statusByLocation,
} = require("./shared");

router.post("/items", isAdmin, async (req, res) => {
  const {
    memberName,
    auctionSource,
    auctionLotNo,
    externalBarcode,
    internalBarcode,
    requestType = 0,
    locationCode = "DOMESTIC_ARRIVAL_ZONE",
    metadata,
  } = req.body || {};
  const normalizedLocationCode = normalizeLocationCode(locationCode);

  if (!externalBarcode && !internalBarcode) {
    return res.status(400).json({
      ok: false,
      message: "externalBarcode or internalBarcode required",
    });
  }

  try {
    await ensureTables();
    const uid = `WMS-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const status = statusByLocation(
      normalizedLocationCode,
      Number(requestType),
    );
    const metadataText =
      metadata === undefined ? null : JSON.stringify(metadata);

    const [result] = await pool.query(
      `
      INSERT INTO wms_items (
        item_uid, member_name, auction_source, auction_lot_no,
        external_barcode, internal_barcode, request_type,
        current_status, current_location_code, metadata_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        uid,
        memberName || null,
        auctionSource || null,
        auctionLotNo || null,
        externalBarcode || null,
        internalBarcode || null,
        Number(requestType),
        status,
        normalizedLocationCode,
        metadataText,
      ],
    );

    const [rows] = await pool.query(`SELECT * FROM wms_items WHERE id = ?`, [
      result.insertId,
    ]);
    res.json({ ok: true, item: rows[0] });
  } catch (error) {
    console.error("WMS create item error:", error);
    res.status(500).json({ ok: false, message: error.message });
  }
});

router.get("/items/:barcode", isAdmin, async (req, res) => {
  try {
    await ensureTables();
    const barcode = req.params.barcode;
    const [rows] = await pool.query(
      `
      SELECT * FROM wms_items
      WHERE external_barcode = ? OR internal_barcode = ?
      LIMIT 1
      `,
      [barcode, barcode],
    );

    if (!rows.length) {
      return res.status(404).json({ ok: false, message: "Item not found" });
    }

    const item = rows[0];
    const [events] = await pool.query(
      `
      SELECT id, barcode_input, from_location_code, to_location_code,
             prev_status, next_status, action_type, staff_name, note, created_at
      FROM wms_scan_events
      WHERE item_id = ?
      ORDER BY id DESC
      LIMIT 50
      `,
      [item.id],
    );

    res.json({ ok: true, item, events });
  } catch (error) {
    console.error("WMS get item error:", error);
    res.status(500).json({ ok: false, message: error.message });
  }
});

module.exports = router;

