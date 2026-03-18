const express = require("express");
const router = express.Router();

const { pool, isAdmin } = require("./shared");

// 활성 경매 조회
router.get("/active-auctions", isAdmin, async (req, res) => {
  const connection = await pool.getConnection();

  try {
    // 활성 현장 경매 조회 (final 상태)
    const [liveAuctions] = await connection.query(`
      SELECT 
        l.id, l.item_id, l.final_price, l.status, l.first_price, l.second_price,
        i.original_title, i.category, i.brand, i.image
      FROM live_bids l
      JOIN crawled_items i ON l.item_id = i.item_id
      WHERE l.status = 'final'
      ORDER BY l.updated_at DESC
      LIMIT 5
    `);

    // 활성 직접 경매 조회
    const [directAuctions] = await connection.query(`
      SELECT 
        d.id, d.item_id, d.current_price, d.status,
        i.original_title, i.category, i.brand, i.image
      FROM direct_bids d
      JOIN crawled_items i ON d.item_id = i.item_id
      WHERE d.status = 'active'
      ORDER BY d.updated_at DESC
      LIMIT 5
    `);

    res.status(200).json({
      liveAuctions,
      directAuctions,
    });
  } catch (err) {
    console.error("Error fetching active auctions:", err);
    res.status(500).json({ message: "Error fetching active auctions" });
  } finally {
    connection.release();
  }
});

module.exports = router;

