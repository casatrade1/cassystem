const express = require("express");
const router = express.Router();

const { pool, cache, isCacheValid, updateCache } = require("./shared");

// ===== 브랜드 목록 조회 =====
router.get("/brands", async (req, res) => {
  try {
    if (isCacheValid(cache.filters.lists.brands)) {
      return res.json(cache.filters.lists.brands.data);
    }

    const [results] = await pool.query(`
      SELECT DISTINCT brand 
      FROM values_items 
      WHERE brand IS NOT NULL
      ORDER BY brand ASC
    `);

    const brandsList = results.map((row) => row.brand);
    updateCache(cache.filters.lists.brands, brandsList);
    res.json(brandsList);
  } catch (error) {
    console.error("Error fetching brands:", error);
    res.status(500).json({ message: "Error fetching brands" });
  }
});

module.exports = router;

