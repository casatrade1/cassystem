const express = require("express");

const { pool } = require("../../../utils/DB");
const { createOrUpdateSettlement } = require("../../../utils/settlement");
const { syncWmsByBidStatus } = require("../../../utils/wms-bid-sync");
const { isAdmin } = require("../shared");

const router = express.Router();

// direct_bids 수정 라우터
router.put("/:id", isAdmin, async (req, res) => {
  const { id } = req.params;
  const {
    current_price,
    status,
    submitted_to_platform,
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
      "SELECT * FROM direct_bids WHERE id = ?",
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

    if (current_price !== undefined) {
      updates.push("current_price = ?");
      params.push(current_price);
    }
    if (status !== undefined) {
      // 유효한 status 값 체크
      const validBidStatuses = ["active", "completed", "cancelled"];
      if (!validBidStatuses.includes(status)) {
        await connection.rollback();
        return res.status(400).json({
          message:
            "Invalid status. Must be one of: " + validBidStatuses.join(", "),
        });
      }
      updates.push("status = ?");
      params.push(status);
      // shipping_status를 명시적으로 제공하지 않은 경우 자동 설정
      if (shipping_status === undefined) {
        if (status === "completed") {
          updates.push("shipping_status = ?");
          params.push("completed");
        } else {
          updates.push("shipping_status = ?");
          params.push("pending");
        }
      }
    }
    // shipping_status 독립 처리 (status = 'completed'일 때만 허용)
    if (shipping_status !== undefined) {
      const validShippingStatuses = [
        "pending",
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
    if (submitted_to_platform !== undefined) {
      // boolean 값 확인
      if (typeof submitted_to_platform !== "boolean") {
        await connection.rollback();
        return res.status(400).json({
          message: "submitted_to_platform must be a boolean value",
        });
      }
      updates.push("submitted_to_platform = ?");
      params.push(submitted_to_platform);
    }
    if (winning_price !== undefined) {
      updates.push("winning_price = ?");
      params.push(winning_price);
    }

    // 업데이트할 필드가 없으면 에러 반환
    if (updates.length === 0 && shipping_status === undefined) {
      await connection.rollback();
      return res.status(400).json({
        message:
          "No valid fields to update. Allowed fields: current_price, status, submitted_to_platform, winning_price, shipping_status",
      });
    }

    if (updates.length > 0) {
      // updated_at 자동 업데이트 추가
      updates.push("updated_at = NOW()");
      params.push(id);

      const updateQuery = `UPDATE direct_bids SET ${updates.join(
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

    // shipping_status가 명시적으로 제공되거나 status 변경으로 자동 확정된 경우 WMS 동기화
    const effectiveShippingStatus =
      shipping_status !== undefined
        ? shipping_status
        : status === "completed"
          ? "completed"
          : status !== undefined
            ? "pending"
            : null;

    if (effectiveShippingStatus !== null) {
      const syncResult = await syncWmsByBidStatus(connection, {
        bidType: "direct",
        bidId: Number(id),
        itemId: bid.item_id || null,
        nextStatus: effectiveShippingStatus,
      });
      if (!syncResult?.updated && syncResult?.reason !== "already-synced") {
        console.warn("[WMS sync][direct] shipping_status update not applied:", {
          bidId: Number(id),
          itemId: bid.item_id || null,
          effectiveShippingStatus,
          reason: syncResult?.reason || "unknown",
        });
      }
    }

    await connection.commit();

    // 업데이트된 bid 정보 반환
    const [updatedBids] = await connection.query(
      "SELECT * FROM direct_bids WHERE id = ?",
      [id],
    );

    // status나 winning_price가 변경된 경우 정산 업데이트
    if (status !== undefined || winning_price !== undefined) {
      const [bidWithItem] = await connection.query(
        `SELECT d.user_id, i.scheduled_date 
         FROM direct_bids d 
         JOIN crawled_items i ON d.item_id = i.item_id 
         WHERE d.id = ?`,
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
