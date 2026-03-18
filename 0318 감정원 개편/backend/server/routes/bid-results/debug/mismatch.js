const express = require("express");
const router = express.Router();

const { pool, isAdmin } = require("./shared");

/**
 * GET /api/bid-results/debug/settlement-mismatch
 * Settlement와 실제 입찰 데이터가 맞지 않는 경우 조사
 */
router.get("/debug/settlement-mismatch", isAdmin, async (req, res) => {
  const connection = await pool.getConnection();

  try {
    // 1. 모든 정산 데이터 조회
    const [settlements] = await connection.query(
      `SELECT * FROM daily_settlements ORDER BY user_id, settlement_date`,
    );

    const mismatches = [];

    for (const settlement of settlements) {
      // 2. 해당 정산에 해당하는 실제 입찰 데이터 조회
      const [liveBids] = await connection.query(
        `SELECT l.*, i.auc_num, i.category
         FROM live_bids l
         LEFT JOIN crawled_items i ON l.item_id = i.item_id
         WHERE l.user_id = ? 
           AND DATE(i.scheduled_date) = ?
           AND l.status = 'completed'
           AND l.winning_price > 0
           AND l.final_price >= l.winning_price`,
        [settlement.user_id, settlement.settlement_date],
      );

      const [directBids] = await connection.query(
        `SELECT d.*, i.auc_num, i.category
         FROM direct_bids d
         LEFT JOIN crawled_items i ON d.item_id = i.item_id
         WHERE d.user_id = ? 
           AND DATE(i.scheduled_date) = ?
           AND d.status = 'completed'
           AND d.winning_price > 0
           AND d.current_price >= d.winning_price`,
        [settlement.user_id, settlement.settlement_date],
      );

      const actualItems = [...liveBids, ...directBids];

      // 3. 실제 데이터와 정산 데이터 비교
      const actualItemCount = actualItems.length;
      const settlementItemCount = settlement.item_count;

      // 실제 엔화 총액 계산
      let actualTotalJpy = 0;
      let actualAppraisalCount = 0;
      let actualRepairCount = 0;
      let actualRepairFee = 0;

      actualItems.forEach((item) => {
        actualTotalJpy += Number(item.winning_price);
        if (item.appr_id) actualAppraisalCount++;
        if (item.repair_requested_at) {
          actualRepairCount++;
          actualRepairFee += Number(item.repair_fee) || 0;
        }
      });

      // 불일치 확인
      const hasMismatch =
        actualItemCount !== settlementItemCount ||
        actualTotalJpy !== Number(settlement.total_japanese_yen) ||
        actualAppraisalCount !== settlement.appraisal_count ||
        actualRepairCount !== settlement.repair_count ||
        actualRepairFee !== Number(settlement.repair_fee);

      if (hasMismatch) {
        mismatches.push({
          settlement_id: settlement.id,
          user_id: settlement.user_id,
          settlement_date: settlement.settlement_date,
          discrepancies: {
            item_count: {
              settlement: settlementItemCount,
              actual: actualItemCount,
              match: actualItemCount === settlementItemCount,
            },
            total_japanese_yen: {
              settlement: Number(settlement.total_japanese_yen),
              actual: actualTotalJpy,
              match: actualTotalJpy === Number(settlement.total_japanese_yen),
            },
            appraisal_count: {
              settlement: settlement.appraisal_count,
              actual: actualAppraisalCount,
              match: actualAppraisalCount === settlement.appraisal_count,
            },
            repair_count: {
              settlement: settlement.repair_count,
              actual: actualRepairCount,
              match: actualRepairCount === settlement.repair_count,
            },
            repair_fee: {
              settlement: Number(settlement.repair_fee),
              actual: actualRepairFee,
              match: actualRepairFee === Number(settlement.repair_fee),
            },
          },
          actual_items: actualItems.map((item) => ({
            id: item.id,
            item_id: item.item_id,
            winning_price: item.winning_price,
            appr_id: item.appr_id,
            repair_requested_at: item.repair_requested_at,
            repair_fee: item.repair_fee,
            status: item.status,
          })),
        });
      }
    }

    // 4. 정산은 있는데 실제 입찰이 없는 경우 체크
    const [orphanSettlements] = await connection.query(
      `SELECT s.* 
       FROM daily_settlements s
       WHERE NOT EXISTS (
         SELECT 1 FROM live_bids l 
         JOIN crawled_items i ON l.item_id = i.item_id
         WHERE l.user_id = s.user_id 
           AND DATE(i.scheduled_date) = s.settlement_date
           AND l.status = 'completed'
           AND l.winning_price > 0
       )
       AND NOT EXISTS (
         SELECT 1 FROM direct_bids d
         JOIN crawled_items i ON d.item_id = i.item_id
         WHERE d.user_id = s.user_id 
           AND DATE(i.scheduled_date) = s.settlement_date
           AND d.status = 'completed'
           AND d.winning_price > 0
       )`,
    );

    // 5. 입찰은 있는데 정산이 없는 경우 체크
    const [missingSettlements] = await connection.query(
      `SELECT DISTINCT l.user_id, DATE(i.scheduled_date) as settlement_date, COUNT(*) as item_count
       FROM live_bids l
       JOIN crawled_items i ON l.item_id = i.item_id
       WHERE l.status = 'completed'
         AND l.winning_price > 0
         AND l.final_price >= l.winning_price
         AND NOT EXISTS (
           SELECT 1 FROM daily_settlements s
           WHERE s.user_id = l.user_id 
             AND s.settlement_date = DATE(i.scheduled_date)
         )
       GROUP BY l.user_id, DATE(i.scheduled_date)
       
       UNION
       
       SELECT DISTINCT d.user_id, DATE(i.scheduled_date) as settlement_date, COUNT(*) as item_count
       FROM direct_bids d
       JOIN crawled_items i ON d.item_id = i.item_id
       WHERE d.status = 'completed'
         AND d.winning_price > 0
         AND d.current_price >= d.winning_price
         AND NOT EXISTS (
           SELECT 1 FROM daily_settlements s
           WHERE s.user_id = d.user_id 
             AND s.settlement_date = DATE(i.scheduled_date)
         )
       GROUP BY d.user_id, DATE(i.scheduled_date)`,
    );

    res.json({
      summary: {
        total_settlements: settlements.length,
        mismatched_count: mismatches.length,
        orphan_settlements_count: orphanSettlements.length,
        missing_settlements_count: missingSettlements.length,
      },
      mismatches: mismatches,
      orphan_settlements: orphanSettlements,
      missing_settlements: missingSettlements,
    });
  } catch (err) {
    console.error("Error checking settlement mismatch:", err);
    res.status(500).json({ message: "Error checking settlement mismatch" });
  } finally {
    connection.release();
  }
});

module.exports = router;

