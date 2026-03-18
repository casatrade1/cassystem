const { normalizeLocationCode } = require("./locations");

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
  const normalizedToLocationCode = normalizeLocationCode(toLocationCode);
  let nextBidStatus = null;
  if (
    normalizedToLocationCode === "DOMESTIC_ARRIVAL_ZONE" ||
    normalizedToLocationCode === "INBOUND_ZONE" ||
    normalizedToLocationCode === "HOLD_ZONE"
  ) {
    // HOLD_ZONE도 domestic_arrived로 분류 (국내 도착했지만 보류된 상태)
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

  // WMS 스캔 위치에 따라 bid 테이블의 shipping_status를 직접 업데이트한다.
  // status = 'completed'인 경우에만 허용 (불변성 보장)
  const bidTable = bidType === "direct" ? "direct_bids" : "live_bids";
  await conn.query(
    `UPDATE ${bidTable} SET shipping_status = ?, updated_at = NOW() WHERE id = ? AND status = 'completed'`,
    [nextBidStatus, bidId],
  );

  // 소스 연결이 비어 있던 기존 WMS 데이터는 여기서 백필한다.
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
  syncBidStatusByLocation,
};

