const express = require("express");
const router = express.Router();

const {
  pool,
  calculateTotalPrice,
  calculateFee,
  getExchangeRate,
  isAdminUser,
} = require("../shared");

const { listDailyBidResults } = require("../../../../services/bidResults/listDailyBidResults");

/**
 * GET /api/bid-results
 * 사용자의 일별 입찰 결과 조회
 */
router.get("/", async (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const userId = req.session.user.id;
    const isAdminUserRole = isAdminUser(req.session.user);

    const payload = await listDailyBidResults({
      query: req.query,
      userId,
      isAdminUserRole,
      pool,
      calculateTotalPrice,
      calculateFee,
      getExchangeRate,
    });

    res.json(payload);
  } catch (err) {
    console.error("Error fetching bid results:", err);
    res.status(500).json({ message: "Error fetching bid results" });
  }
});

module.exports = router;
