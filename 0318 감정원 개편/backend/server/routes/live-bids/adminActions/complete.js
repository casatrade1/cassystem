const express = require("express");
const router = express.Router();

const { pool } = require("../../../utils/DB");
const {
  createOrUpdateSettlement,
  adjustDepositBalance,
} = require("../../../utils/settlement");
const {
  refundDeposit,
  refundLimit,
  getBidDeductAmount,
} = require("../../../utils/deposit");
const { syncWmsByBidStatus } = require("../../../utils/wms-bid-sync");
const { isAdmin } = require("../shared");

// 낙찰 완료 처리 - 단일 또는 다중 처리 지원
router.put("/complete", isAdmin, async (req, res) => {
  const { id, ids, winningPrice } = req.body; // 단일 id 또는 다중 ids 배열 수신

  // id나 ids 중 하나는 필수
  if (!id && (!ids || !Array.isArray(ids) || ids.length === 0)) {
    return res.status(400).json({ message: "Bid ID(s) are required" });
  }

  // 단일 ID를 배열로 변환하여 일관된 처리
  const bidIds = id ? [id] : ids;

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 한 번의 쿼리로 여러 입찰 상태를 업데이트
    const placeholders = bidIds.map(() => "?").join(",");

    let updateResult;
    let completedCount = 0;
    let cancelledCount = 0;

    // 낙찰 금액이 있는 경우
    if (winningPrice !== undefined) {
      // 취소될 입찰 정보 조회 (예치금/한도 복구를 위해)
      const [bidsToCancel] = await connection.query(
        `SELECT lb.id, lb.user_id, u.account_type
         FROM live_bids lb
         JOIN user_accounts u ON lb.user_id = u.user_id
         WHERE lb.id IN (${placeholders}) AND lb.status = 'final' AND lb.final_price < ?`,
        [...bidIds, winningPrice],
      );

      // 예치금/한도 복구
      for (const bid of bidsToCancel) {
        const deductAmount = await getBidDeductAmount(
          connection,
          bid.id,
          "live_bid",
        );

        if (deductAmount > 0) {
          if (bid.account_type === "individual") {
            await refundDeposit(
              connection,
              bid.user_id,
              deductAmount,
              "live_bid",
              bid.id,
              "낙찰가 초과로 인한 취소 환불",
            );
          } else {
            await refundLimit(
              connection,
              bid.user_id,
              deductAmount,
              "live_bid",
              bid.id,
              "낙찰가 초과로 인한 취소 환불",
            );
          }
        }
      }

      // 취소 처리: winningPrice > final_price
      const [cancelResult] = await connection.query(
        `UPDATE live_bids SET status = 'cancelled', winning_price = ? WHERE id IN (${placeholders}) AND status = 'final' AND final_price < ?`,
        [winningPrice, ...bidIds, winningPrice],
      );
      cancelledCount = cancelResult.affectedRows;

      // 완료 처리: winningPrice <= final_price
      const [completeResult] = await connection.query(
        `UPDATE live_bids SET status = 'completed', shipping_status = 'completed', winning_price = ?, completed_at = NOW() WHERE id IN (${placeholders}) AND status = 'final' AND final_price >= ?`,
        [winningPrice, ...bidIds, winningPrice],
      );
      completedCount = completeResult.affectedRows;

      updateResult = {
        affectedRows: cancelledCount + completedCount,
      };
    } else {
      // 낙찰 금액이 없을 경우 기존 최종 입찰가를 winning_price로 설정하여 완료 처리
      [updateResult] = await connection.query(
        `UPDATE live_bids SET status = 'completed', shipping_status = 'completed', winning_price = final_price, completed_at = NOW() WHERE id IN (${placeholders}) AND status = 'final'`,
        bidIds,
      );
      completedCount = updateResult.affectedRows;
    }

    // commit 전에 완료될 입찰 데이터 조회
    let completedBidsData = [];
    if (completedCount > 0) {
      [completedBidsData] = await connection.query(
        `SELECT l.id, l.item_id, l.user_id, l.winning_price, l.final_price, i.title, i.scheduled_date 
        FROM live_bids l 
        LEFT JOIN crawled_items i ON l.item_id = i.item_id 
        WHERE l.id IN (${placeholders}) AND l.status = 'completed'`,
        bidIds,
      );

      for (const completedBid of completedBidsData) {
        const syncResult = await syncWmsByBidStatus(connection, {
          bidType: "live",
          bidId: Number(completedBid.id),
          itemId: completedBid.item_id || null,
          nextStatus: "completed",
        });
        if (!syncResult?.updated && syncResult?.reason !== "already-synced") {
          console.warn(
            "[WMS sync][live][complete] status update not applied:",
            {
              bidId: Number(completedBid.id),
              itemId: completedBid.item_id || null,
              reason: syncResult?.reason || "unknown",
            },
          );
        }
      }
    }

    await connection.commit();

    // 완료된 입찰에 대해 정산 생성 및 조정 처리
    for (const bid of completedBidsData) {
      try {
        const date = new Date(bid.scheduled_date).toISOString().split("T")[0];

        // 정산 생성
        await createOrUpdateSettlement(bid.user_id, date);

        // 계정 타입 확인
        const conn = await pool.getConnection();
        try {
          const [accounts] = await conn.query(
            "SELECT account_type FROM user_accounts WHERE user_id = ?",
            [bid.user_id],
          );

          // 개인 회원인 경우에만 예치금 조정 + payment_status 업데이트
          if (accounts[0]?.account_type === "individual") {
            await adjustDepositBalance(
              bid.user_id,
              bid.winning_price,
              date,
              bid.title,
            );

            await conn.query(
              `UPDATE daily_settlements 
              SET payment_status = 'paid', payment_method = 'deposit' 
              WHERE user_id = ? AND settlement_date = ?`,
              [bid.user_id, date],
            );

            console.log(`[SETTLEMENT] 예치금 조정 완료: user=${bid.user_id}`);
          }
        } finally {
          conn.release();
        }
      } catch (err) {
        console.error(
          `Error processing settlement for user ${bid.user_id}:`,
          err,
        );
      }
    }

    // 응답 메시지 구성
    let message;
    if (id) {
      if (winningPrice !== undefined) {
        if (completedCount > 0) {
          message = "Bid completed successfully";
        } else if (cancelledCount > 0) {
          message = "Bid cancelled (winning price exceeds final price)";
        } else {
          message = "No bid found or already processed";
        }
      } else {
        message = "Bid completed successfully";
      }
    } else {
      const messages = [];
      if (completedCount > 0) {
        messages.push(`${completedCount} bid(s) completed`);
      }
      if (cancelledCount > 0) {
        messages.push(
          `${cancelledCount} bid(s) cancelled (winning price exceeds final price)`,
        );
      }
      message =
        messages.length > 0
          ? messages.join(", ")
          : "No bids found or already processed";
    }

    res.status(200).json({
      message: message,
      completedCount: completedCount,
      cancelledCount: cancelledCount,
      winningPrice: winningPrice,
    });
  } catch (err) {
    await connection.rollback();
    console.error("Error completing bid(s):", err);
    res.status(500).json({ message: "Error completing bid(s)" });
  } finally {
    connection.release();
  }
});

module.exports = router;
