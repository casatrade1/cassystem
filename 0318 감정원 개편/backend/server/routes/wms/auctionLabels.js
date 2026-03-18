const express = require("express");
const router = express.Router();

const {
  pool,
  isAdmin,
  ensureTables,
  toMysqlDatetime,
  fetchBidRequestInfo,
  generateInternalBarcode,
  sourceByAuctionNum,
} = require("./shared");

router.post("/auction-labels", isAdmin, async (req, res) => {
  const { items, requestType = 0 } = req.body || {};
  if (!Array.isArray(items) || !items.length) {
    return res.status(400).json({ ok: false, message: "items is required" });
  }

  let conn;
  try {
    await ensureTables();
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const labels = [];

    for (const row of items) {
      const bidType = row.bid_type || row.bidType;
      const bidId = Number(row.bid_id || row.bidId);
      const itemId = String(row.item_id || row.itemId || "");
      const aucNum = String(
        row.auc_num ||
          row.aucNum ||
          row.auction_lot_no ||
          row.auctionLotNo ||
          "",
      );
      const scheduledAt = row.scheduled_at || row.scheduledAt || null;
      const scheduledAtForDb = toMysqlDatetime(scheduledAt);

      if (!bidType || !bidId || !itemId) continue;

      const [foundRows] = await conn.query(
        `
        SELECT *
        FROM wms_items
        WHERE source_bid_type = ? AND source_bid_id = ?
        LIMIT 1
        `,
        [bidType, bidId],
      );

      const reqInfo = await fetchBidRequestInfo(conn, bidType, bidId);
      const effectiveRequestType = Number.isFinite(Number(requestType))
        ? Number(requestType) || reqInfo.requestType
        : reqInfo.requestType;

      let wmsItem = foundRows[0];
      let internalBarcode = wmsItem?.internal_barcode || null;

      if (!internalBarcode) {
        internalBarcode = await generateInternalBarcode(
          conn,
          scheduledAt,
          aucNum,
          itemId,
        );
      }

      if (!wmsItem) {
        const uid = `WMS-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
        const status = "DOMESTIC_ARRIVED";
        const locationCode = "DOMESTIC_ARRIVAL_ZONE";
        const metadata = {
          generatedFrom: "auction-completed",
          title: row.original_title || null,
          brand: row.brand || null,
          category: row.category || null,
        };

        const [ins] = await conn.query(
          `
          INSERT INTO wms_items (
            item_uid, member_name, auction_source, auction_lot_no,
            external_barcode, internal_barcode, request_type,
            current_status, current_location_code, metadata_text,
            source_bid_type, source_bid_id, source_item_id, source_scheduled_date
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            uid,
            row.company_name || null,
            sourceByAuctionNum(aucNum),
            itemId,
            null,
            internalBarcode,
            effectiveRequestType,
            status,
            locationCode,
            JSON.stringify(metadata),
            bidType,
            bidId,
            itemId,
            scheduledAtForDb,
          ],
        );

        const [newRows] = await conn.query(
          `SELECT * FROM wms_items WHERE id = ? LIMIT 1`,
          [ins.insertId],
        );
        wmsItem = newRows[0];
      } else {
        const patchFields = [];
        const patchParams = [];

        if (!wmsItem.internal_barcode) {
          patchFields.push("internal_barcode = ?");
          patchParams.push(internalBarcode);
          wmsItem.internal_barcode = internalBarcode;
        }

        if (Number(wmsItem.request_type || 0) !== effectiveRequestType) {
          patchFields.push("request_type = ?");
          patchParams.push(effectiveRequestType);
          wmsItem.request_type = effectiveRequestType;
        }

        if (patchFields.length > 0) {
          patchFields.push("updated_at = NOW()");
          await conn.query(
            `
            UPDATE wms_items
            SET ${patchFields.join(", ")}
            WHERE id = ?
            `,
            [...patchParams, wmsItem.id],
          );
        }
      }

      // 라벨 생성 시점: bid 테이블 shipping_status = 'domestic_arrived' 로 전환
      // (WMS 아이템이 DOMESTIC_ARRIVAL_ZONE에 등록됨 = 국내 도착 처리)
      const bidTableForLabel =
        bidType === "direct" ? "direct_bids" : "live_bids";
      await conn.query(
        `UPDATE ${bidTableForLabel} SET shipping_status = 'domestic_arrived', updated_at = NOW() WHERE id = ? AND status = 'completed'`,
        [bidId],
      );

      labels.push({
        bid_type: bidType,
        bid_id: bidId,
        item_id: itemId,
        auc_num: aucNum,
        scheduled_at: scheduledAt,
        customer_name: row.company_name || "",
        company_name: row.company_name || "",
        original_title: row.original_title || "",
        internal_barcode: wmsItem.internal_barcode,
        request_type: effectiveRequestType,
        request_label: reqInfo.requestLabel,
        has_appraisal: Boolean(reqInfo.hasAppraisal),
      });
    }

    await conn.commit();
    res.json({ ok: true, labels });
  } catch (error) {
    if (conn) await conn.rollback();
    console.error("WMS auction-labels error:", error);
    res.status(500).json({ ok: false, message: error.message });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
