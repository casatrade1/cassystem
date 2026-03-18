const express = require("express");
const router = express.Router();

const { pool, cache, isCacheValid, updateCache } = require("./shared");

// ===== 카테고리 목록 조회 =====
router.get("/categories", async (req, res) => {
  try {
    if (isCacheValid(cache.filters.lists.categories)) {
      return res.json(cache.filters.lists.categories.data);
    }

    const [results] = await pool.query(`
      SELECT DISTINCT category 
      FROM values_items 
      WHERE category IS NOT NULL
      ORDER BY category ASC
    `);

    const categoriesList = results.map((row) => row.category);
    updateCache(cache.filters.lists.categories, categoriesList);
    res.json(categoriesList);
  } catch (error) {
    console.error("Error fetching categories:", error);
    res.status(500).json({ message: "Error fetching categories" });
  }
});

module.exports = router;

