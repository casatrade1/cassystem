const express = require("express");
const router = express.Router();

const { pool } = require("../../../utils/DB");
const submitBid = require("../../../utils/submitBid");
const {
  createOrUpdateSettlement,
  adjustDepositBalance,
} = require("../../../utils/settlement");
const {
  refundDeposit,
  refundLimit,
  getBidDeductAmount,
} = require("../../../utils/deposit");
const { syncWmsByBidStatus } = require("../../../utils/wms-bid-sync");
const { isAdmin } = require("../shared");

// 낙찰 실패 처리 - 단일 또는 다중 처리 지원
router.put("/cancel", isAdmin, async (req, res) => {
  const { id, ids } = req.body; // 단일 id 또는 다중 ids 배열 수신

  // id나 ids 중 하나는 필수
  if (!id && (!ids || !Array.isArray(ids) || ids.length === 0)) {
    return res.status(400).json({ message: "Bid ID(s) are required" });
  }

  // 단일 ID를 배열로 변환하여 일관된 처리
  const bidIds = id ? [id] : ids;

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const placeholders = bidIds.map(() => "?").join(",");

    // 1. 취소할 입찰 정보 조회 (관리자는 completed도 취소 가능)
    const [bids] = await connection.query(
      `SELECT d.id, d.user_id, d.status, i.scheduled_date
       FROM direct_bids d
       JOIN crawled_items i ON d.item_id = i.item_id
       WHERE d.id IN (${placeholders})`,
      bidIds,
    );

    if (bids.length === 0) {
      await connection.rollback();
      return res.status(400).json({ message: "No bids to cancel" });
    }

    // 2. 입찰 취소 처리 (shipping_status도 pending으로 리셋)
    await connection.query(
      `UPDATE direct_bids SET status = 'cancelled', shipping_status = 'pending' WHERE id IN (${placeholders})`,
      bidIds,
    );

    // 3. 예치금/한도 복구 및 정산 재계산
    for (const bid of bids) {
      const [account] = await connection.query(
        "SELECT account_type FROM user_accounts WHERE user_id = ?",
        [bid.user_id],
      );

      // 차감액 조회
      const deductAmount = await getBidDeductAmount(
        connection,
        bid.id,
        "direct_bid",
      );

      if (deductAmount > 0) {
        if (account[0]?.account_type === "individual") {
          // 예치금 복구
          await refundDeposit(
            connection,
            bid.user_id,
            deductAmount,
            "direct_bid",
            bid.id,
            "입찰 취소 환불",
          );
        } else {
          // 한도 복구
          await refundLimit(
            connection,
            bid.user_id,
            deductAmount,
            "direct_bid",
            bid.id,
            "입찰 취소 환불",
          );
        }
      }

      // 정산 재계산
      const settlementDate = new Date(bid.scheduled_date)
        .toISOString()
        .split("T")[0];
      await createOrUpdateSettlement(bid.user_id, settlementDate);
    }

    await connection.commit();

    res.status(200).json({
      message: id
        ? "Bid cancelled successfully"
        : `${bids.length} bids cancelled successfully`,
      status: "cancelled",
    });
  } catch (err) {
    await connection.rollback();
    console.error("Error cancelling bid(s):", err);
    res.status(500).json({ message: "Error cancelling bid(s)" });
  } finally {
    connection.release();
  }
});

module.exports = router;
