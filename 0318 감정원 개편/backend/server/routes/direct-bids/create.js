const express = require("express");
const router = express.Router();

const { placeDirectBid, HttpError } = require("../../services/directBids/placeDirectBid");

// 사용자의 입찰 (자동 생성/업데이트) - 자동 제출 기능 추가
router.post("/", async (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const result = await placeDirectBid({
      user: req.session.user,
      body: req.body,
    });

    res.status(result.status).json(result.body);
  } catch (err) {
    if (err instanceof HttpError) {
      return res.status(err.status).json(err.body);
    }
    console.error("Error placing bid:", err);
    return res.status(500).json({ message: "Error placing bid" });
  }
});

module.exports = router;
