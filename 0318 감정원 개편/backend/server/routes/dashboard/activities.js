const express = require("express");
const router = express.Router();

const { pool, isAdmin } = require("./shared");

// 최근 활동 조회
router.get("/activities", isAdmin, async (req, res) => {
  const { limit = 10 } = req.query;
  const connection = await pool.getConnection();

  try {
    // 최근 현장 경매 활동
    const [recentLiveBids] = await connection.query(
      `
      SELECT id, status, updated_at
      FROM live_bids
      ORDER BY updated_at DESC
      LIMIT ?
    `,
      [parseInt(limit, 10)],
    );

    // 최근 직접 경매 활동
    const [recentDirectBids] = await connection.query(
      `
      SELECT id, status, updated_at
      FROM direct_bids
      ORDER BY updated_at DESC
      LIMIT ?
    `,
      [parseInt(limit, 10)],
    );

    // 자바스크립트에서 데이터 가공
    const liveBidActivities = recentLiveBids.map((bid) => ({
      type: "bid",
      content: `현장 경매: ${bid.id} 상태 변경 - ${bid.status}`,
      time: bid.updated_at,
    }));

    const directBidActivities = recentDirectBids.map((bid) => ({
      type: "auction",
      content: `직접 경매: ${bid.id} 상태 변경 - ${bid.status}`,
      time: bid.updated_at,
    }));

    // 모든 활동 병합 및 최신순 정렬
    const allActivities = [...liveBidActivities, ...directBidActivities]
      .sort((a, b) => new Date(b.time) - new Date(a.time))
      .slice(0, parseInt(limit, 10));

    res.status(200).json(allActivities);
  } catch (err) {
    console.error("Error fetching recent activities:", err);
    res.status(500).json({ message: "Error fetching recent activities" });
  } finally {
    connection.release();
  }
});

module.exports = router;

