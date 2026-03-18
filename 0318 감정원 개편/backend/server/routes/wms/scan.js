const express = require("express");
const router = express.Router();

const {
  pool,
  isAdmin,
  ensureTables,
  normalizeLocationCode,
  isLikelyItemBarcode,
  autoCreateItemByScan,
  statusByLocation,
  syncBidStatusByLocation,
  LOCATION_NAME_MAP,
} = require("./shared");

router.post("/scan", isAdmin, async (req, res) => {
  const {
    barcode,
    toLocationCode,
    actionType = "MOVE",
    staffName,
    note,
    holdReason,
  } = req.body || {};

  if (!barcode || !toLocationCode) {
    return res
      .status(400)
      .json({ ok: false, message: "barcode and toLocationCode are required" });
  }
  const normalizedToLocationCode = normalizeLocationCode(toLocationCode);

  let conn;
  try {
    await ensureTables();
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [itemRows] = await conn.query(
      `
      SELECT *
      FROM wms_items
      WHERE external_barcode = ? OR internal_barcode = ?
      LIMIT 1
      `,
      [barcode, barcode],
    );

    let item = itemRows[0];
    if (!item) {
      // 국내도착 스캔에서는 미등록 바코드를 자동 등록한다.
      if (
        normalizedToLocationCode === "DOMESTIC_ARRIVAL_ZONE" ||
        normalizedToLocationCode === "INBOUND_ZONE"
      ) {
        if (!isLikelyItemBarcode(barcode)) {
          await conn.rollback();
          return res.status(400).json({
            ok: false,
            message:
              "유효한 물건 바코드만 자동등록됩니다. 숫자가 포함된 물건 바코드를 다시 스캔하세요.",
          });
        }
        item = await autoCreateItemByScan(
          conn,
          barcode,
          normalizedToLocationCode,
        );
      } else {
        await conn.rollback();
        return res.status(404).json({
          ok: false,
          message:
            "Item not found. 국내도착존 스캔으로 먼저 자동등록하거나 수동 등록하세요.",
        });
      }
    }
    const nextStatus = statusByLocation(
      normalizedToLocationCode,
      Number(item.request_type),
    );
    const nextHoldReason =
      normalizedToLocationCode === "HOLD_ZONE" ? holdReason || null : null;

    await conn.query(
      `
      UPDATE wms_items
      SET current_location_code = ?,
          current_status = ?,
          hold_reason = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [normalizedToLocationCode, nextStatus, nextHoldReason, item.id],
    );

    await conn.query(
      `
      INSERT INTO wms_scan_events (
        item_id, barcode_input, from_location_code, to_location_code,
        prev_status, next_status, action_type, staff_name, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        item.id,
        barcode,
        item.current_location_code,
        normalizedToLocationCode,
        item.current_status,
        nextStatus,
        actionType,
        staffName || null,
        note || null,
      ],
    );

    // 경매관리 상태와 WMS 존 이동을 동기화한다.
    await syncBidStatusByLocation(conn, item, normalizedToLocationCode);

    await conn.commit();

    const [updatedRows] = await pool.query(
      `SELECT * FROM wms_items WHERE id = ?`,
      [item.id],
    );

    const moved = updatedRows[0] || {};
    const fromCode = item.current_location_code || null;
    const toCode = normalizedToLocationCode || null;
    const fromName = LOCATION_NAME_MAP[fromCode] || fromCode || "-";
    const toName = LOCATION_NAME_MAP[toCode] || toCode || "-";
    req.adminActivityContext = {
      menu: "WMS",
      title: "WMS 스캔 처리",
      targetType: "wms_item",
      targetId:
        moved.internal_barcode ||
        moved.external_barcode ||
        item.internal_barcode ||
        item.external_barcode ||
        String(item.id),
      summary: [
        `바코드: ${barcode}`,
        `이동: ${fromName} -> ${toName}`,
        moved.source_bid_type && moved.source_bid_id
          ? `연결경매: ${moved.source_bid_type}#${moved.source_bid_id}`
          : null,
      ]
        .filter(Boolean)
        .join(" | "),
      detail: {
        itemId: item.id,
        internalBarcode: moved.internal_barcode || null,
        externalBarcode: moved.external_barcode || null,
        fromLocationCode: fromCode,
        toLocationCode: toCode,
        nextStatus: nextStatus,
        sourceBidType: moved.source_bid_type || null,
        sourceBidId: moved.source_bid_id || null,
      },
    };

    res.json({ ok: true, item: updatedRows[0] });
  } catch (error) {
    if (conn) await conn.rollback();
    console.error("WMS scan error:", error);
    res.status(500).json({ ok: false, message: error.message });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

