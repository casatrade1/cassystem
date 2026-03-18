const {
  createOrUpdateSettlement,
  adjustDepositBalance,
} = require("../../utils/settlement");
const {
  refundDeposit,
  refundLimit,
  getBidDeductAmount,
} = require("../../utils/deposit");
const { syncWmsByBidStatus } = require("../../utils/wms-bid-sync");

async function completeDirectBids({ pool, bidIds, winningPrice }) {
  const placeholders = bidIds.map(() => "?").join(",");

  const connection = await pool.getConnection();

  let committed = false;

  try {
    await connection.beginTransaction();

    // ===== 1. 입찰 상태 업데이트 =====
    let completedCount = 0;
    let cancelledCount = 0;

    if (winningPrice !== undefined) {
      // 낙찰가 있는 경우: winning_price와 비교
      const [cancelResult] = await connection.query(
        `UPDATE direct_bids 
         SET status = 'cancelled', winning_price = ? 
         WHERE id IN (${placeholders}) 
           AND status = 'active' 
           AND current_price < ?`,
        [winningPrice, ...bidIds, winningPrice],
      );
      cancelledCount = cancelResult.affectedRows;

      const [completeResult] = await connection.query(
        `UPDATE direct_bids 
         SET status = 'completed', shipping_status = 'completed', winning_price = ?, completed_at = NOW() 
         WHERE id IN (${placeholders}) 
           AND status = 'active' 
           AND current_price >= ?`,
        [winningPrice, ...bidIds, winningPrice],
      );
      completedCount = completeResult.affectedRows;
    } else {
      // 낙찰가 없는 경우: current_price를 winning_price로 사용
      const [completeResult] = await connection.query(
        `UPDATE direct_bids 
         SET status = 'completed', shipping_status = 'completed', winning_price = current_price, completed_at = NOW() 
         WHERE id IN (${placeholders}) 
           AND status = 'active'`,
        bidIds,
      );
      completedCount = completeResult.affectedRows;
    }

    if (completedCount === 0 && cancelledCount === 0) {
      await connection.rollback();
      const error = new Error("No bids found or already processed");
      error.statusCode = 400;
      throw error;
    }

    // ===== 2. 완료된 입찰 데이터 조회 =====
    let completedBids = [];
    if (completedCount > 0) {
      const [rows] = await connection.query(
        `SELECT 
           d.id, 
           d.user_id, 
           d.item_id,
           d.winning_price, 
           d.current_price, 
           i.title, 
           i.scheduled_date 
         FROM direct_bids d 
         LEFT JOIN crawled_items i ON d.item_id = i.item_id 
         WHERE d.id IN (${placeholders}) 
           AND d.status = 'completed'`,
        bidIds,
      );
      completedBids = rows;

      console.log(
        `[COMPLETE] ${completedBids.length}건 낙찰 확정:`,
        completedBids.map((b) => `ID:${b.id} User:${b.user_id}`).join(", "),
      );

      for (const completedBid of completedBids) {
        const syncResult = await syncWmsByBidStatus(connection, {
          bidType: "direct",
          bidId: Number(completedBid.id),
          itemId: completedBid.item_id || null,
          nextStatus: "completed",
        });
        if (!syncResult?.updated && syncResult?.reason !== "already-synced") {
          console.warn(
            "[WMS sync][direct][complete] status update not applied:",
            {
              bidId: Number(completedBid.id),
              itemId: completedBid.item_id || null,
              reason: syncResult?.reason || "unknown",
            },
          );
        }
      }
    }

    // ===== 3. 동일 상품의 다른 입찰 취소 및 예치금/한도 복구 =====
    for (const bid of completedBids) {
      // 3-1) 취소할 다른 입찰들 조회
      const [otherBids] = await connection.query(
        `SELECT d.id, d.user_id, u.account_type 
         FROM direct_bids d
         JOIN user_accounts u ON d.user_id = u.user_id
         WHERE d.item_id = ? 
           AND d.id NOT IN (${placeholders}) 
           AND d.status = 'active'`,
        [bid.item_id, ...bidIds],
      );

      // 3-2) 각 입찰에 대해 예치금/한도 복구
      for (const otherBid of otherBids) {
        const otherBidDeductAmount = await getBidDeductAmount(
          connection,
          otherBid.id,
          "direct_bid",
        );

        if (otherBidDeductAmount > 0) {
          if (otherBid.account_type === "individual") {
            await refundDeposit(
              connection,
              otherBid.user_id,
              otherBidDeductAmount,
              "direct_bid",
              otherBid.id,
              "낙찰 완료로 인한 취소 환불",
            );
          } else {
            await refundLimit(
              connection,
              otherBid.user_id,
              otherBidDeductAmount,
              "direct_bid",
              otherBid.id,
              "낙찰 완료로 인한 취소 환불",
            );
          }
        }
      }

      // 3-3) 입찰 상태 변경
      await connection.query(
        `UPDATE direct_bids 
         SET status = 'cancelled' 
         WHERE item_id = ? 
           AND id NOT IN (${placeholders}) 
           AND status = 'active'`,
        [bid.item_id, ...bidIds],
      );
    }

    await connection.commit();
    committed = true;

    // ===== 4. 후속 처리: 정산 생성 및 예치금 조정 =====
    const processedSettlements = new Set();

    for (const bid of completedBids) {
      try {
        // 정산 날짜 계산 (scheduled_date 기준)
        const settlementDate = new Date(bid.scheduled_date)
          .toISOString()
          .split("T")[0];

        const settlementKey = `${bid.user_id}-${settlementDate}`;

        // 이미 처리한 (사용자, 날짜) 조합은 스킵
        if (processedSettlements.has(settlementKey)) {
          continue;
        }
        processedSettlements.add(settlementKey);

        console.log(
          `[SETTLEMENT] 정산 생성: user=${bid.user_id}, date=${settlementDate}`,
        );

        // 정산 생성/업데이트
        await createOrUpdateSettlement(bid.user_id, settlementDate);

        // 계정 타입 확인
        const [accounts] = await connection.query(
          "SELECT account_type FROM user_accounts WHERE user_id = ?",
          [bid.user_id],
        );

        // 개인 회원인 경우 예치금 조정 + payment_status 업데이트
        if (accounts[0]?.account_type === "individual") {
          await adjustDepositBalance(connection, bid.user_id, settlementDate);

          await connection.query(
            `UPDATE daily_settlements 
             SET payment_status = 'paid', payment_method = 'deposit' 
             WHERE user_id = ? AND settlement_date = ?`,
            [bid.user_id, settlementDate],
          );

          console.log(`[SETTLEMENT] 예치금 조정 완료: user=${bid.user_id}`);
        }
      } catch (settlementError) {
        console.error(
          `[SETTLEMENT ERROR] user=${bid.user_id}:`,
          settlementError,
        );
        // 정산 생성 실패해도 낙찰 확정은 유지
      }
    }

    return { completedCount, cancelledCount };
  } catch (err) {
    if (!committed) {
      await connection.rollback();
    }
    throw err;
  } finally {
    connection.release();
  }
}

module.exports = { completeDirectBids };
