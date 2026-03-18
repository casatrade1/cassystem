const express = require("express");
const router = express.Router();

const { pool, isAdmin } = require("./shared");

// 대시보드 요약 정보 조회
router.get("/summary", isAdmin, async (req, res) => {
  const connection = await pool.getConnection();

  try {
    // 현장 경매 상태별 개수 조회
    const [liveBidsCount] = await connection.query(`
      SELECT status, COUNT(*) as count
      FROM live_bids
      GROUP BY status
    `);

    // 직접 경매 상태 조회
    const [directBidsCount] = await connection.query(`
      SELECT d.status, COUNT(*) as count
      FROM direct_bids d
      GROUP BY d.status
    `);

    // 예약된 경매 조회 (미래 날짜인 경우)
    const [scheduledAuctions] = await connection.query(`
      SELECT COUNT(*) as count
      FROM direct_bids d
      JOIN crawled_items i ON d.item_id = i.item_id
      WHERE i.scheduled_date > NOW()
    `);

    // 결과를 가공하여 응답 형태로 변환
    const liveBidsResult = {
      first: 0,
      second: 0,
      final: 0,
      completed: 0,
      cancelled: 0,
    };

    liveBidsCount.forEach((item) => {
      if (item.status in liveBidsResult) {
        liveBidsResult[item.status] = item.count;
      }
    });

    const directBidsResult = {
      scheduled: scheduledAuctions[0].count || 0,
      active: 0,
      ended: 0,
    };

    directBidsCount.forEach((item) => {
      if (item.status === "active") {
        directBidsResult.active = item.count;
      } else if (item.status === "completed" || item.status === "cancelled") {
        directBidsResult.ended += item.count;
      }
    });

    // 응답 데이터 구성
    const summary = {
      liveBids: liveBidsResult,
      directAuctions: directBidsResult,
    };

    res.status(200).json(summary);
  } catch (err) {
    console.error("Error fetching dashboard summary:", err);
    res.status(500).json({ message: "Error fetching dashboard summary" });
  } finally {
    connection.release();
  }
});

module.exports = router;

