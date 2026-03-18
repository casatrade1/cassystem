const express = require("express");
const router = express.Router();

const { pool } = require("../../../utils/DB");
const { completeDirectBids } = require("../../../services/directBids/completeDirectBids");
const { isAdmin } = require("../shared");

// 낙찰 완료 처리 - 단일 또는 다중 처리 지원
// 낙찰 완료 처리 - 단일 또는 다중 처리 지원
router.put("/complete", isAdmin, async (req, res) => {
  const { id, ids, winningPrice } = req.body;

  // id나 ids 중 하나는 필수
  if (!id && (!ids || !Array.isArray(ids) || ids.length === 0)) {
    return res.status(400).json({ message: "Bid ID(s) are required" });
  }

  const bidIds = id ? [id] : ids;

  try {
    const { completedCount, cancelledCount } = await completeDirectBids({
      pool,
      bidIds,
      winningPrice,
    });

    // ===== 5. 응답 =====
    let message;
    if (id) {
      // 단일 처리
      if (completedCount > 0) {
        message = "Bid completed successfully";
      } else if (cancelledCount > 0) {
        message = "Bid cancelled (winning price exceeds current price)";
      } else {
        message = "No bid found or already processed";
      }
    } else {
      // 다중 처리
      const messages = [];
      if (completedCount > 0) {
        messages.push(`${completedCount} bid(s) completed`);
      }
      if (cancelledCount > 0) {
        messages.push(`${cancelledCount} bid(s) cancelled`);
      }
      message =
        messages.length > 0
          ? messages.join(", ")
          : "No bids found or already processed";
    }

    return res.status(200).json({
      message: message,
      status: "completed",
      completedCount: completedCount,
      cancelledCount: cancelledCount,
      winningPrice: winningPrice,
    });
  } catch (err) {
    if (err?.statusCode === 400) {
      return res.status(400).json({ message: err.message });
    }

    console.error("[COMPLETE ERROR]", err);
    return res.status(500).json({
      message: "Error completing bid(s)",
      error: process.env.NODE_ENV === "development" ? err.message : undefined,
    });
  }
});

module.exports = router;
