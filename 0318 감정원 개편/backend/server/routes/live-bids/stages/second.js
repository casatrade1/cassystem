const express = require("express");
const router = express.Router();

const { pool } = require("../../../utils/DB");
const {
  ecoAucCrawler,
  brandAucCrawler,
  mekikiAucCrawler,
} = require("../../../crawlers/index");
const { validateBidByAuction } = require("../../../utils/submitBid");
const { getUserCommissionRate } = require("../../../utils/settlement");
const { calculateFee, calculateTotalPrice } = require("../../../utils/calculate-fee");
const { getExchangeRate } = require("../../../utils/exchange-rate");
const { deductDeposit, deductLimit } = require("../../../utils/deposit");
const { isAdmin } = require("../shared");

// 관리자의 2차 입찰가 제안
router.put("/:id/second", isAdmin, async (req, res) => {
  const { id } = req.params;
  const { secondPrice, itemId } = req.body;
  const parsedSecondPrice = Number(secondPrice);

  if (!Number.isFinite(parsedSecondPrice) || parsedSecondPrice <= 0) {
    return res.status(400).json({ message: "Second price is required" });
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

    if (bid.status !== "first") {
      await connection.rollback();
      return res.status(400).json({ message: "Bid is not in first stage" });
    }

    // itemId가 있으면 동일 상품의 1차 입찰 전체에 적용, 없으면 단건 적용
    const targetItemId = String(itemId || bid.item_id || "").trim();
    let updateResult;

    if (targetItemId) {
      [updateResult] = await connection.query(
        'UPDATE live_bids SET second_price = ?, status = "second" WHERE item_id = ? AND status = "first"',
        [parsedSecondPrice, targetItemId],
      );
    } else {
      [updateResult] = await connection.query(
        'UPDATE live_bids SET second_price = ?, status = "second" WHERE id = ? AND status = "first"',
        [parsedSecondPrice, id],
      );
      // 단건 응답을 맞추기 위해 item_id가 없을 때도 1건 기준 정보 제공
    }

    await connection.commit();

    res.status(200).json({
      message: "Second price proposed successfully",
      bidId: id,
      itemId: targetItemId || null,
      status: "second",
      secondPrice: parsedSecondPrice,
      updatedCount: Number(updateResult?.affectedRows || 0),
    });
  } catch (err) {
    await connection.rollback();
    console.error("Error proposing second price:", err);
    res.status(500).json({ message: "Error proposing second price" });
  } finally {
    connection.release();
  }
});

module.exports = router;
