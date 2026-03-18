const express = require("express");
const router = express.Router();

const { pool, requireAdminUser } = require("./shared");

// 특정 회원 입찰 내역 조회
router.get("/:id/bid-history", requireAdminUser, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const userId = req.params.id;

    const [userRows] = await conn.query(
      `SELECT id, login_id, company_name
       FROM users
       WHERE id = ? AND role = 'normal'
       LIMIT 1`,
      [userId],
    );

    if (!userRows.length) {
      return res.status(404).json({ message: "회원을 찾을 수 없습니다." });
    }

    const [summaryRows] = await conn.query(
      `
      SELECT
        COUNT(*) AS total_bid_count,
        COALESCE(SUM(t.bid_price_jpy), 0) AS total_bid_jpy,
        COALESCE(
          SUM(
            CASE
              WHEN t.status = 'completed' THEN 1
              ELSE 0
            END
          ),
          0
        ) AS completed_count
      FROM (
        SELECT
          l.status,
          COALESCE(
            CAST(REPLACE(COALESCE(l.winning_price, l.final_price, l.second_price, l.first_price), ',', '') AS DECIMAL(18,2)),
            0
          ) AS bid_price_jpy
        FROM live_bids l
        WHERE l.user_id = ?
          AND l.status = 'completed'
        UNION ALL
        SELECT
          d.status,
          COALESCE(
            CAST(REPLACE(COALESCE(d.winning_price, d.current_price), ',', '') AS DECIMAL(18,2)),
            0
          ) AS bid_price_jpy
        FROM direct_bids d
        WHERE d.user_id = ?
          AND d.status = 'completed'
      ) t
      `,
      [userId, userId],
    );

    const [historyRows] = await conn.query(
      `
      SELECT *
      FROM (
        SELECT
          'live' AS bid_type,
          l.id AS bid_id,
          l.item_id,
          COALESCE(ci.original_title, ci.title) AS item_title,
          ci.auc_num,
          l.status,
          COALESCE(
            CAST(REPLACE(COALESCE(l.winning_price, l.final_price, l.second_price, l.first_price), ',', '') AS DECIMAL(18,2)),
            0
          ) AS bid_price_jpy,
          COALESCE(l.completed_at, l.updated_at, l.created_at) AS bid_at
        FROM live_bids l
        LEFT JOIN crawled_items ci
          ON CONVERT(ci.item_id USING utf8mb4) = CONVERT(l.item_id USING utf8mb4)
        WHERE l.user_id = ?
          AND l.status = 'completed'
        UNION ALL
        SELECT
          'direct' AS bid_type,
          d.id AS bid_id,
          d.item_id,
          COALESCE(ci.original_title, ci.title) AS item_title,
          ci.auc_num,
          d.status,
          COALESCE(
            CAST(REPLACE(COALESCE(d.winning_price, d.current_price), ',', '') AS DECIMAL(18,2)),
            0
          ) AS bid_price_jpy,
          COALESCE(d.completed_at, d.updated_at, d.created_at) AS bid_at
        FROM direct_bids d
        LEFT JOIN crawled_items ci
          ON CONVERT(ci.item_id USING utf8mb4) = CONVERT(d.item_id USING utf8mb4)
        WHERE d.user_id = ?
          AND d.status = 'completed'
      ) h
      ORDER BY h.bid_at DESC, h.bid_id DESC
      LIMIT 200
      `,
      [userId, userId],
    );

    const summary = summaryRows[0] || {
      total_bid_count: 0,
      total_bid_jpy: 0,
      completed_count: 0,
    };

    res.json({
      user: userRows[0],
      summary: {
        totalBidCount: Number(summary.total_bid_count || 0),
        totalBidJpy: Number(summary.total_bid_jpy || 0),
        completedCount: Number(summary.completed_count || 0),
      },
      history: historyRows || [],
    });
  } catch (error) {
    console.error("회원 입찰 내역 조회 오류:", error);
    res
      .status(500)
      .json({ message: "회원 입찰 내역 조회 중 오류가 발생했습니다." });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

