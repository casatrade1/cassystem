const stageUtils = require("./stages");

function zoneAndStatusByDecision(decisionType) {
  if (decisionType === "INTERNAL") {
    return {
      zoneCode: "INTERNAL_REPAIR_ZONE",
      statusCode: "INTERNAL_REPAIR_IN_PROGRESS",
      actionType: "REPAIR_INTERNAL_START",
    };
  }
  if (decisionType === "NONE") {
    return {
      zoneCode: "REPAIR_DONE_ZONE",
      statusCode: "REPAIR_DONE",
      actionType: "REPAIR_SKIP_DONE",
    };
  }

  return {
    zoneCode: "EXTERNAL_REPAIR_ZONE",
    statusCode: "EXTERNAL_REPAIR_IN_PROGRESS",
    actionType: "REPAIR_EXTERNAL_START",
  };
}

function statusByZone(zoneCode) {
  switch (zoneCode) {
    case "DOMESTIC_ARRIVAL_ZONE":
      return "DOMESTIC_ARRIVED";
    case "INTERNAL_REPAIR_ZONE":
      return "INTERNAL_REPAIR_IN_PROGRESS";
    case "EXTERNAL_REPAIR_ZONE":
      return "EXTERNAL_REPAIR_IN_PROGRESS";
    case "REPAIR_DONE_ZONE":
      return "REPAIR_DONE";
    case "OUTBOUND_ZONE":
      return "OUTBOUND_READY";
    default:
      return "INTERNAL_REPAIR_IN_PROGRESS";
  }
}

async function moveItemToZone({ conn, item, toZoneCode, actionType, staffName, note }) {
  const nextStatus = statusByZone(toZoneCode);
  await conn.query(
    `
    UPDATE wms_items
    SET current_location_code = ?,
        current_status = ?,
        updated_at = NOW()
    WHERE id = ?
    `,
    [toZoneCode, nextStatus, item.id],
  );

  await conn.query(
    `
    INSERT INTO wms_scan_events (
      item_id,
      barcode_input,
      from_location_code,
      to_location_code,
      prev_status,
      next_status,
      action_type,
      staff_name,
      note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      item.id,
      item.internal_barcode || item.external_barcode || `ITEM:${item.id}`,
      item.current_location_code,
      toZoneCode,
      item.current_status,
      nextStatus,
      actionType,
      staffName,
      note || null,
    ],
  );
  return nextStatus;
}

async function resolveSourceBid(conn, item) {
  if (item?.source_bid_type && item?.source_bid_id) {
    return {
      bidType: String(item.source_bid_type),
      bidId: Number(item.source_bid_id),
    };
  }
  if (!item?.source_item_id) return null;

  const sourceItemId = String(item.source_item_id);
  const [directRows] = await conn.query(
    `
    SELECT id, updated_at
    FROM direct_bids
    WHERE item_id = ?
      AND status = 'completed'
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
    `,
    [sourceItemId],
  );
  const [liveRows] = await conn.query(
    `
    SELECT id, updated_at
    FROM live_bids
    WHERE item_id = ?
      AND status = 'completed'
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
    `,
    [sourceItemId],
  );

  const candidates = [
    directRows[0] ? { bidType: "direct", ...directRows[0] } : null,
    liveRows[0] ? { bidType: "live", ...liveRows[0] } : null,
  ]
    .filter(Boolean)
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));

  if (!candidates.length) return null;
  return { bidType: candidates[0].bidType, bidId: Number(candidates[0].id) };
}

async function syncBidStatusByLocation(conn, item, toLocationCode) {
  const normalizedToLocationCode = stageUtils.normalizeLocationCode(toLocationCode);
  let nextBidStatus = null;
  if (normalizedToLocationCode === "DOMESTIC_ARRIVAL_ZONE" || normalizedToLocationCode === "INBOUND_ZONE") {
    nextBidStatus = "domestic_arrived";
  } else if (
    normalizedToLocationCode === "REPAIR_ZONE" ||
    normalizedToLocationCode === "INTERNAL_REPAIR_ZONE" ||
    normalizedToLocationCode === "EXTERNAL_REPAIR_ZONE" ||
    normalizedToLocationCode === "REPAIR_DONE_ZONE"
  ) {
    nextBidStatus = "processing";
  } else if (normalizedToLocationCode === "OUTBOUND_ZONE") {
    nextBidStatus = "shipped";
  }

  if (!nextBidStatus) return;
  const resolved = await resolveSourceBid(conn, item);
  if (!resolved) return;
  const { bidType, bidId } = resolved;

  const bidTable = bidType === "direct" ? "direct_bids" : "live_bids";
  await conn.query(
    `UPDATE ${bidTable} SET shipping_status = ?, updated_at = NOW() WHERE id = ? AND status = 'completed'`,
    [nextBidStatus, bidId],
  );

  if (!item.source_bid_type || !item.source_bid_id) {
    await conn.query(
      `
      UPDATE wms_items
      SET source_bid_type = ?, source_bid_id = ?, updated_at = NOW()
      WHERE id = ?
      `,
      [bidType, bidId, item.id],
    );
  }
}

module.exports = {
  zoneAndStatusByDecision,
  statusByZone,
  moveItemToZone,
  resolveSourceBid,
  syncBidStatusByLocation,
};

