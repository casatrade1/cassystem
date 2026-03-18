async function fixSettlementMismatch({ pool, createOrUpdateSettlement }) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const results = {
      created: [],
      deleted: [],
      skipped: [],
      errors: [],
    };

    // 1. 입찰은 있는데 정산이 없는 경우 → 정산 생성
    const [missingSettlements] = await connection.query(
      `SELECT DISTINCT l.user_id, DATE(i.scheduled_date) as settlement_date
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
       
       UNION
       
       SELECT DISTINCT d.user_id, DATE(i.scheduled_date) as settlement_date
       FROM direct_bids d
       JOIN crawled_items i ON d.item_id = i.item_id
       WHERE d.status = 'completed'
         AND d.winning_price > 0
         AND d.current_price >= d.winning_price
         AND NOT EXISTS (
           SELECT 1 FROM daily_settlements s
           WHERE s.user_id = d.user_id 
             AND s.settlement_date = DATE(i.scheduled_date)
         )`,
    );

    for (const missing of missingSettlements) {
      try {
        await createOrUpdateSettlement(
          missing.user_id,
          missing.settlement_date,
        );
        results.created.push({
          user_id: missing.user_id,
          settlement_date: missing.settlement_date,
        });
      } catch (err) {
        results.errors.push({
          user_id: missing.user_id,
          settlement_date: missing.settlement_date,
          error: err.message,
        });
      }
    }

    // 2. 정산은 있는데 입찰이 없는 경우 → 정산 삭제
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

    for (const orphan of orphanSettlements) {
      await connection.query("DELETE FROM daily_settlements WHERE id = ?", [
        orphan.id,
      ]);
      results.deleted.push({
        settlement_id: orphan.id,
        user_id: orphan.user_id,
        settlement_date: orphan.settlement_date,
      });
    }

    // 3. 정산과 입찰이 모두 있지만 데이터가 맞지 않는 경우 → createOrUpdateSettlement 호출
    const [allSettlements] = await connection.query(
      `SELECT DISTINCT user_id, settlement_date FROM daily_settlements`,
    );

    for (const settlement of allSettlements) {
      // 이미 생성되거나 삭제된 항목은 스킵
      const alreadyProcessed =
        results.created.some(
          (c) =>
            c.user_id === settlement.user_id &&
            c.settlement_date === settlement.settlement_date,
        ) ||
        results.deleted.some(
          (d) =>
            d.user_id === settlement.user_id &&
            d.settlement_date === settlement.settlement_date,
        );

      if (alreadyProcessed) {
        continue;
      }

      try {
        // 실제 입찰 데이터 조회
        const [liveBids] = await connection.query(
          `SELECT l.winning_price, l.appr_id, l.repair_requested_at, l.repair_fee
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
          `SELECT d.winning_price, d.appr_id, d.repair_requested_at, d.repair_fee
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

        // 정산 데이터 조회
        const [settlementData] = await connection.query(
          `SELECT * FROM daily_settlements WHERE user_id = ? AND settlement_date = ?`,
          [settlement.user_id, settlement.settlement_date],
        );

        if (settlementData.length === 0) continue;

        const currentSettlement = settlementData[0];

        // 실제 값 계산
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
          actualItems.length !== currentSettlement.item_count ||
          actualTotalJpy !== Number(currentSettlement.total_japanese_yen) ||
          actualAppraisalCount !== currentSettlement.appraisal_count ||
          actualRepairCount !== currentSettlement.repair_count ||
          actualRepairFee !== Number(currentSettlement.repair_fee);

        if (hasMismatch) {
          await createOrUpdateSettlement(
            settlement.user_id,
            settlement.settlement_date,
          );
          results.created.push({
            user_id: settlement.user_id,
            settlement_date: settlement.settlement_date,
            note: "Updated existing settlement due to mismatch",
          });
        } else {
          results.skipped.push({
            user_id: settlement.user_id,
            settlement_date: settlement.settlement_date,
            reason: "No mismatch found",
          });
        }
      } catch (err) {
        results.errors.push({
          user_id: settlement.user_id,
          settlement_date: settlement.settlement_date,
          error: err.message,
        });
      }
    }

    await connection.commit();

    return results;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

module.exports = { fixSettlementMismatch };
