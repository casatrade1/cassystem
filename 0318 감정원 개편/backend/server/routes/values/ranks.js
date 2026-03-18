const express = require("express");
const router = express.Router();

const { pool, cache, isCacheValid, updateCache } = require("./shared");

// ===== 등급 조회 (최적화: 복잡한 CASE문 제거) =====
router.get("/ranks", async (req, res) => {
  try {
    if (isCacheValid(cache.filters.withStats.ranks)) {
      return res.json(cache.filters.withStats.ranks.data);
    }

    const [results] = await pool.query(`
      SELECT rank, COUNT(*) as count
      FROM values_items
      WHERE rank IS NOT NULL
      GROUP BY rank
      ORDER BY FIELD(rank, 'N', 'S', 'A', 'AB', 'B', 'BC', 'C', 'D', 'E', 'F')
    `);

    updateCache(cache.filters.withStats.ranks, results);
    res.json(results);
  } catch (error) {
    console.error("Error fetching ranks:", error);
    res.status(500).json({ message: "Error fetching ranks" });
  }
});

module.exports = router;

