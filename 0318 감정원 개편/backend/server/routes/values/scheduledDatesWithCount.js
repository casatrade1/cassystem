const express = require("express");
const router = express.Router();

const { pool, cache, isCacheValid, updateCache } = require("./shared");

// ===== 통계와 함께 날짜 조회 (원본과 동일한 시간대 처리) =====
router.get("/scheduled-dates-with-count", async (req, res) => {
  try {
    if (isCacheValid(cache.filters.withStats.dates)) {
      return res.json(cache.filters.withStats.dates.data);
    }

    const [results] = await pool.query(`
      SELECT DATE(scheduled_date) as Date, COUNT(*) as count
      FROM values_items
      WHERE scheduled_date IS NOT NULL
      GROUP BY DATE(scheduled_date)
      ORDER BY Date ASC
    `);

    updateCache(cache.filters.withStats.dates, results);
    res.json(results);
  } catch (error) {
    console.error("Error fetching scheduled dates with count:", error);
    res
      .status(500)
      .json({ message: "Error fetching scheduled dates with count" });
  }
});

module.exports = router;

