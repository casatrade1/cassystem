const express = require("express");
const router = express.Router();

const { pool } = require("./shared");

// ===== 추천 아이템 조회 라우터 =====
router.get("/recommended", async (req, res) => {
  const { limit = 10, minScore = 1 } = req.query;

  try {
    const [items] = await pool.query(
      `
      SELECT ci.* FROM crawled_items ci
      WHERE ci.is_enabled = 1 AND ci.recommend >= ?
      ORDER BY ci.recommend DESC, ci.scheduled_date ASC
      LIMIT ?
    `,
      [parseInt(minScore), parseInt(limit)],
    );

    res.json(items);
  } catch (error) {
    console.error("Error fetching recommended items:", error);
    res.status(500).json({ message: "Error fetching recommended items" });
  }
});

module.exports = router;

