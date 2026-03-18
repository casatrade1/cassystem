const express = require("express");
const router = express.Router();

const { pool } = require("./shared");

// ===== 단순 필터 조회 API들 =====
router.get("/brands", async (req, res) => {
  try {
    const [results] = await pool.query(`
      SELECT DISTINCT ci.brand 
      FROM crawled_items ci 
      WHERE ci.is_enabled = 1 AND ci.brand IS NOT NULL AND ci.brand != ''
      ORDER BY ci.brand
    `);

    res.json(results.map((row) => row.brand));
  } catch (error) {
    console.error("Error fetching brands:", error);
    res.status(500).json({ message: "Error fetching brands" });
  }
});

router.get("/categories", async (req, res) => {
  try {
    const [results] = await pool.query(`
      SELECT DISTINCT ci.category 
      FROM crawled_items ci 
      WHERE ci.is_enabled = 1 AND ci.category IS NOT NULL AND ci.category != ''
      ORDER BY ci.category
    `);

    res.json(results.map((row) => row.category));
  } catch (error) {
    console.error("Error fetching categories:", error);
    res.status(500).json({ message: "Error fetching categories" });
  }
});

module.exports = router;

