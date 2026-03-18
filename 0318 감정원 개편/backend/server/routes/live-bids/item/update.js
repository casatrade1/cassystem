const express = require("express");

const { pool } = require("../../../utils/DB");
const { createOrUpdateSettlement } = require("../../../utils/settlement");
const { syncWmsByBidStatus } = require("../../../utils/wms-bid-sync");
const { isAdmin } = require("../shared");

const router = express.Router();

// live_bids 수정 라우터
router.put("/:id", isAdmin, async (req, res) => {
  const { id } = req.params;
  const {
    first_price,
    second_price,
    final_price,
    status,
    winning_price,
    shipping_status,
  } = req.body;

  if (!id) {
    return res.status(400).json({ message: "Bid ID is required" });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 입찰 정보 확인
    const [bids] = await connection.query(
      "SELECT * FROM live_bids WHERE id = ?",
      [id],
    );

    if (bids.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: "Bid not found" });
    }
    const bid = bids[0];

    // 업데이트할 필드들과 값들을 동적으로 구성
    const updates = [];
    const params = [];

    if (first_price !== undefined) {
      updates.push("first_price = ?");
      params.push(first_price);
    }
    if (second_price !== undefined) {
      updates.push("second_price = ?");
      params.push(second_price);
    }
    if (final_price !== undefined) {
      updates.push("final_price = ?");
      params.push(final_price);
    }
    if (status !== undefined) {
      // 유효한 bid status 값 체크 (물류 상태 제외)
      const validBidStatuses = [
        "first",
        "second",
        "final",
        "completed",
        "cancelled",
      ];
      if (!validBidStatuses.includes(status)) {
        await connection.rollback();
        return res.status(400).json({
          message:
            "Invalid status. Must be one of: " + validBidStatuses.join(", "),
        });
      }
      updates.push("status = ?");
      params.push(status);
      // status 연동 shipping_status 자동 설정 (명시적 shipping_status 값이 없는 경우)
      if (shipping_status === undefined) {
        if (status === "completed") {
          updates.push("shipping_status = 'completed'");
        } else {
          updates.push("shipping_status = 'pending'");
        }
      }
    }
    if (shipping_status !== undefined) {
      // shipping_status 독립 설정: status='completed'인 상태여야만 허용
      const validShippingStatuses = [
        "completed",
        "domestic_arrived",
        "processing",
        "shipped",
      ];
      if (!validShippingStatuses.includes(shipping_status)) {
        await connection.rollback();
        return res.status(400).json({
          message:
            "Invalid shipping_status. Must be one of: " +
            validShippingStatuses.join(", "),
        });
      }
      const currentStatus = status !== undefined ? status : bid.status;
      if (currentStatus !== "completed") {
        await connection.rollback();
        return res.status(400).json({
          message: "shipping_status can only be set when status is 'completed'",
        });
      }
      updates.push("shipping_status = ?");
      params.push(shipping_status);
    }
    if (winning_price !== undefined) {
      updates.push("winning_price = ?");
      params.push(winning_price);
    }

    // 업데이트할 필드가 없으면 에러 반환
    if (updates.length === 0) {
      await connection.rollback();
      return res.status(400).json({
        message:
          "No valid fields to update. Allowed fields: first_price, second_price, final_price, status, shipping_status, winning_price",
      });
    }

    if (updates.length > 0) {
      // updated_at 자동 업데이트 추가
      updates.push("updated_at = NOW()");
      params.push(id);

      const updateQuery = `UPDATE live_bids SET ${updates.join(
        ", ",
      )} WHERE id = ?`;

      const [updateResult] = await connection.query(updateQuery, params);

      if (updateResult.affectedRows === 0) {
        await connection.rollback();
        return res
          .status(404)
          .json({ message: "Bid not found or no changes made" });
      }
    }

    // bid status 변경 시 WMS 동기화
    if (status !== undefined) {
      const syncResult = await syncWmsByBidStatus(connection, {
        bidType: "live",
        bidId: Number(id),
        itemId: bid.item_id || null,
        nextStatus: status,
      });
      if (!syncResult?.updated && syncResult?.reason !== "already-synced") {
        console.warn("[WMS sync][live] status update not applied:", {
          bidId: Number(id),
          itemId: bid.item_id || null,
          status,
          reason: syncResult?.reason || "unknown",
        });
      }
    }

    // shipping_status 변경 시 WMS 동기화
    if (shipping_status !== undefined) {
      const syncResult = await syncWmsByBidStatus(connection, {
        bidType: "live",
        bidId: Number(id),
        itemId: bid.item_id || null,
        nextStatus: shipping_status,
      });
      if (!syncResult?.updated && syncResult?.reason !== "already-synced") {
        console.warn("[WMS sync][live] shipping_status update not applied:", {
          bidId: Number(id),
          itemId: bid.item_id || null,
          shipping_status,
          reason: syncResult?.reason || "unknown",
        });
      }
    }

    await connection.commit();

    // 업데이트된 bid 정보 반환
    const [updatedBids] = await connection.query(
      "SELECT * FROM live_bids WHERE id = ?",
      [id],
    );

    // status나 winning_price가 변경된 경우 정산 업데이트
    if (status !== undefined || winning_price !== undefined) {
      const [bidWithItem] = await connection.query(
        `SELECT l.user_id, i.scheduled_date 
         FROM live_bids l 
         JOIN crawled_items i ON l.item_id = i.item_id 
         WHERE l.id = ?`,
        [id],
      );

      if (bidWithItem.length > 0 && bidWithItem[0].scheduled_date) {
        const settlementDate = new Date(bidWithItem[0].scheduled_date)
          .toISOString()
          .split("T")[0];
        createOrUpdateSettlement(bidWithItem[0].user_id, settlementDate).catch(
          console.error,
        );
      }
    }

    res.status(200).json({
      message: "Bid updated successfully",
      bid: updatedBids[0],
    });
  } catch (err) {
    await connection.rollback();
    console.error("Error updating bid:", err);
    res.status(500).json({ message: "Error updating bid" });
  } finally {
    connection.release();
  }
});

module.exports = router;
