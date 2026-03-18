const express = require("express");
const router = express.Router();

const { pool } = require("../../../utils/DB");
const { submitFinalLiveBid } = require("../../../services/liveBids/submitFinalLiveBid");

// 고객의 최종 입찰가 제출
router.put("/:id/final", async (req, res) => {
  const { id } = req.params;
  const { finalPrice } = req.body;

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const userId = req.session.user.id;

  if (!finalPrice) {
    return res.status(400).json({ message: "Final price is required" });
  }

  try {
    const result = await submitFinalLiveBid({
      pool,
      bidId: id,
      userId,
      finalPrice,
      sessionUser: req.session.user,
    });

    return res.status(200).json({
      message: "Final price submitted successfully",
      bidId: id,
      status: result.status,
      finalPrice,
      deductAmount: result.deductAmount,
    });
  } catch (err) {
    if (err?.statusCode) {
      return res.status(err.statusCode).json(err.body);
    }

    console.error("Error submitting final price:", err);
    return res.status(500).json({ message: "Error submitting final price" });
  }
});

module.exports = router;
