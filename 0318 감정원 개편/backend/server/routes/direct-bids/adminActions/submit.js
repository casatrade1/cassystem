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

// 입찰 수동 제출 API
router.post("/:id/submit", isAdmin, async (req, res) => {
  const { id } = req.params;

  try {
    // 입찰 정보 조회
    const connection = await pool.getConnection();

    try {
      const [bids] = await connection.query(
        "SELECT * FROM direct_bids WHERE id = ?",
        [id],
      );

      if (bids.length === 0) {
        return res.status(404).json({ message: "Bid not found" });
      }

      const bid = bids[0];

      // 이미 제출된 입찰인지 확인
      if (bid.submitted_to_platform) {
        return res.status(400).json({
          message: "This bid has already been submitted to the platform",
        });
      }

      // 입찰 상태 확인
      if (bid.status !== "active") {
        return res.status(400).json({
          message: "Only active bids can be submitted to the platform",
        });
      }

      // JOIN을 사용하여 item 정보 가져오기
      const [itemResults] = await connection.query(
        "SELECT i.* FROM crawled_items i JOIN direct_bids b ON i.item_id = b.item_id AND i.auc_num = (SELECT auc_num FROM crawled_items WHERE item_id = b.item_id LIMIT 1) WHERE b.id = ?",
        [id],
      );

      if (itemResults.length === 0) {
        return res.status(404).json({ message: "Item not found" });
      }

      const item = itemResults[0];

      // submitBid 함수 호출
      const result = await submitBid(
        {
          bid_id: id,
          price: bid.current_price,
        },
        item,
      );

      if (result.success) {
        return res.status(200).json({
          message: "Bid successfully submitted to platform",
          bidId: id,
          success: true,
        });
      } else {
        return res.status(result.statusCode || 500).json({
          message: result.message,
          error: result.error,
          success: false,
        });
      }
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error("Error submitting bid:", error);
    return res.status(500).json({
      message: "Error submitting bid",
      error: error.message,
      success: false,
    });
  }
});

module.exports = router;
