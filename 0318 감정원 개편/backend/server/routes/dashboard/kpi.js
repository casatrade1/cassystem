const express = require("express");
const router = express.Router();

const { pool, isAdmin } = require("./shared");

// 비즈니스 KPI 조회
router.get("/kpi", isAdmin, async (req, res) => {
  const connection = await pool.getConnection();

  try {
    // 오늘 날짜 기준으로 시작 시간 설정
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStr = today.toISOString().split("T")[0];

    // 완료된 경매와 취소된 경매 수 조회
    const [liveBidsStatus] = await connection.query(`
      SELECT status, COUNT(*) as count
      FROM live_bids
      WHERE status IN ('completed', 'cancelled')
      GROUP BY status
    `);

    // 직접 경매 상태 조회
    const [directBidsStatus] = await connection.query(`
      SELECT status, COUNT(*) as count
      FROM direct_bids
      WHERE status IN ('completed', 'cancelled')
      GROUP BY status
    `);

    // 평균 입찰가 조회
    const [liveBidPrices] = await connection.query(`
      SELECT final_price
      FROM live_bids
      WHERE final_price IS NOT NULL
    `);

    const [directBidPrices] = await connection.query(`
      SELECT current_price
      FROM direct_bids
      WHERE current_price IS NOT NULL
    `);

    // 오늘의 입찰 수 조회
    const [todayLiveBids] = await connection.query(
      `
      SELECT COUNT(*) as count
      FROM live_bids
      WHERE DATE(created_at) = ?
    `,
      [todayStr],
    );

    const [todayDirectBids] = await connection.query(
      `
      SELECT COUNT(*) as count
      FROM direct_bids
      WHERE DATE(created_at) = ?
    `,
      [todayStr],
    );

    // 자바스크립트에서 데이터 가공
    let completedCount = 0;
    let cancelledCount = 0;

    liveBidsStatus.forEach((item) => {
      if (item.status === "completed") completedCount += item.count;
      if (item.status === "cancelled") cancelledCount += item.count;
    });

    directBidsStatus.forEach((item) => {
      if (item.status === "completed") completedCount += item.count;
      if (item.status === "cancelled") cancelledCount += item.count;
    });

    const totalProcessed = completedCount + cancelledCount;
    const successRate =
      totalProcessed > 0
        ? ((completedCount / totalProcessed) * 100).toFixed(1)
        : 0;

    // 평균 입찰가 계산
    const allPrices = [
      ...liveBidPrices.map((item) => item.final_price),
      ...directBidPrices.map((item) => item.current_price),
    ].filter((price) => price !== null && price !== undefined);

    let avgBidPrice = 0;
    if (allPrices.length > 0) {
      const sum = allPrices.reduce((acc, price) => acc + price, 0);
      avgBidPrice = Math.round(sum / allPrices.length);
    }

    // 오늘의 입찰 수 합산
    const todayBids =
      (todayLiveBids[0]?.count || 0) + (todayDirectBids[0]?.count || 0);

    res.status(200).json({
      successRate,
      avgBidPrice,
      todayBids,
    });
  } catch (err) {
    console.error("Error fetching business KPI data:", err);
    res.status(500).json({ message: "Error fetching business KPI data" });
  } finally {
    connection.release();
  }
});

module.exports = router;

