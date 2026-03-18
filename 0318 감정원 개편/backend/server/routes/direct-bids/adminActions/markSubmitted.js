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

// 플랫폼 반영 완료 표시 - 단일 또는 다중 처리 지원
router.put("/mark-submitted", isAdmin, async (req, res) => {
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

    // 한 번의 쿼리로 여러 입찰의 플랫폼 반영 상태를 업데이트
    const placeholders = bidIds.map(() => "?").join(",");

    const [updateResult] = await connection.query(
      `UPDATE direct_bids SET submitted_to_platform = TRUE WHERE id IN (${placeholders}) AND submitted_to_platform = FALSE`,
      bidIds,
    );

    await connection.commit();

    res.status(200).json({
      message: id
        ? "Bid marked as submitted successfully"
        : `${updateResult.affectedRows} bids marked as submitted successfully`,
      submitted_to_platform: true,
    });
  } catch (err) {
    await connection.rollback();
    console.error("Error marking bid(s) as submitted:", err);
    res.status(500).json({ message: "Error marking bid(s) as submitted" });
  } finally {
    connection.release();
  }
});

module.exports = router;
