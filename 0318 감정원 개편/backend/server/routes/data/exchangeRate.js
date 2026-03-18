const express = require("express");
const router = express.Router();

const { getExchangeRate, getCachedExchangeRate } = require("./shared");

// ===== 환율 조회 =====
router.get("/exchange-rate", async (req, res) => {
  try {
    const rate = await getExchangeRate();
    res.json({ rate });
  } catch (error) {
    console.error("Error fetching exchange rate:", error);

    // 실패 시 캐시된 환율 반환
    const cachedRate = getCachedExchangeRate();
    res.json({
      rate: cachedRate,
      cached: true,
      error: "Failed to fetch new exchange rate, using cached data",
    });
  }
});

module.exports = router;

