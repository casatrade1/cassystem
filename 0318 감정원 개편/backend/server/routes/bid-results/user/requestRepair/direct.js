const express = require("express");
const router = express.Router();

const {
  pool,
  createOrUpdateSettlement,
  adjustDepositBalance,
  calculateTotalPrice,
  getExchangeRate,
  deductDeposit,
  refundDeposit,
  deductLimit,
  refundLimit,
} = require("../shared");

/**
 * POST /api/bid-results/direct/:id/request-repair
 * 직접 경매 수선 접수/수정 (어드민 전용)
 */
router.post("/direct/:id/request-repair", async (req, res) => {
  const bidId = req.params.id;
  const { repair_details, repair_fee } = req.body;

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const userId = req.session.user.id;

  // 어드민만 수선 접수 가능
  if (req.session.user.login_id !== "admin") {
    return res
      .status(403)
      .json({ message: "관리자만 수선 접수가 가능합니다." });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [bids] = await connection.query(
      `SELECT d.*, i.brand, i.title, i.scheduled_date
       FROM direct_bids d 
       JOIN crawled_items i ON d.item_id = i.item_id 
       WHERE d.id = ? AND d.status = 'completed' AND d.winning_price > 0`,
      [bidId],
    );

    if (bids.length === 0) {
      await connection.rollback();
      return res.status(404).json({
        message: "낙찰된 상품을 찾을 수 없습니다.",
      });
    }

    const bid = bids[0];
    const isUpdate = !!bid.repair_requested_at;

    // 계정 정보 조회
    const [accounts] = await connection.query(
      `SELECT account_type, deposit_balance, daily_limit, daily_used 
      FROM user_accounts 
      WHERE user_id = ?`,
      [bid.user_id],
    );

    const account = accounts[0];
    const isIndividual = account?.account_type === "individual";

    // 환율 조회 및 원화 환산
    const settlementDate = new Date(bid.scheduled_date)
      .toISOString()
      .split("T")[0];
    const exchangeRate = await getExchangeRate(settlementDate);
    const repairFee = repair_fee || 0;

    // 신규 접수이고 수선비가 있는 경우 예치금/한도 차감
    if (!isUpdate && repairFee > 0) {
      const deductConnection = await pool.getConnection();
      try {
        await deductConnection.beginTransaction();

        if (isIndividual) {
          await deductDeposit(
            deductConnection,
            bid.user_id,
            repairFee,
            "repair",
            bidId,
            `Direct auction repair fee for ${bid.title}`,
          );
        } else {
          await deductLimit(
            deductConnection,
            bid.user_id,
            repairFee,
            "repair",
            bidId,
            `Direct auction repair fee for ${bid.title}`,
          );
        }

        await deductConnection.commit();
        console.log(
          `[Direct Repair] ${isIndividual ? "Deposit" : "Limit"} deducted: ₩${repairFee.toLocaleString()} for bid ${bidId}`,
        );
      } catch (err) {
        await deductConnection.rollback();
        console.error(
          `[Direct Repair] Failed to deduct ${isIndividual ? "deposit" : "limit"}:`,
          err,
        );
        throw err;
      } finally {
        deductConnection.release();
      }
    }

    // 수선 내용과 금액 업데이트 (신규 또는 수정)
    if (isUpdate) {
      // 수정
      await connection.query(
        `UPDATE direct_bids 
         SET repair_details = ?, 
             repair_fee = ? 
         WHERE id = ?`,
        [repair_details || null, repair_fee || null, bidId],
      );
    } else {
      // 신규 접수
      await connection.query(
        `UPDATE direct_bids 
         SET repair_requested_at = NOW(), 
             repair_details = ?, 
             repair_fee = ? 
         WHERE id = ?`,
        [repair_details || null, repair_fee || null, bidId],
      );
    }

    await connection.commit();

    // 정산 업데이트 및 조정
    if (bid.scheduled_date) {
      try {
        await createOrUpdateSettlement(bid.user_id, settlementDate);
        await adjustDepositBalance(
          bid.user_id,
          bid.winning_price,
          settlementDate,
          bid.title,
        );
      } catch (err) {
        console.error(`Error updating settlement for direct repair:`, err);
      }
    }

    // 잔액 확인 및 경고
    const [updatedAccounts] = await pool.query(
      `SELECT account_type, deposit_balance, daily_limit, daily_used 
      FROM user_accounts 
      WHERE user_id = ?`,
      [bid.user_id],
    );

    let balanceWarning = null;
    if (updatedAccounts[0]) {
      const acc = updatedAccounts[0];
      if (acc.account_type === "individual" && acc.deposit_balance < 0) {
        balanceWarning = `예치금 잔액이 부족합니다. 현재 잔액: ¥${acc.deposit_balance.toLocaleString()}`;
      } else if (
        acc.account_type === "corporate" &&
        acc.daily_used >= acc.daily_limit
      ) {
        balanceWarning = `일일 한도가 초과되었습니다. 사용액: ¥${acc.daily_used.toLocaleString()} / 한도: ¥${acc.daily_limit.toLocaleString()}`;
      }
    }

    res.status(isUpdate ? 200 : 201).json({
      message: isUpdate
        ? "수선 정보가 수정되었습니다."
        : "수선 접수가 완료되었습니다.",
      requested_at: bid.repair_requested_at || new Date(),
      repair_details,
      repair_fee,
      repair_fee_krw: repairFee,
      balanceWarning,
    });
  } catch (err) {
    await connection.rollback();
    console.error("수선 처리 중 오류 발생:", err);
    res.status(500).json({
      message: err.message || "수선 처리 중 오류가 발생했습니다.",
    });
  } finally {
    connection.release();
  }
});

module.exports = router;
