const express = require("express");
const router = express.Router();

const { pool, popbillService } = require("./shared");

/**
 * POST /api/popbill/check-payment
 * 사용자가 "입금 완료" 버튼 클릭 시 호출
 */
router.post("/check-payment", async (req, res) => {
  const { transaction_id, skip_retry_increment } = req.body;

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const userId = req.session.user.id;
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1. 거래 조회
    const [transactions] = await conn.query(
      "SELECT * FROM deposit_transactions WHERE id = ? AND user_id = ?",
      [transaction_id, userId],
    );

    if (transactions.length === 0) {
      await conn.rollback();
      return res.status(404).json({ message: "거래를 찾을 수 없습니다." });
    }

    const transaction = transactions[0];
    console.log(
      `[Popbill][check-payment] tx=${transaction_id}, user=${userId}, amount=${Number(transaction.amount || 0)}, depositor="${transaction.depositor_name || ""}", retry=${transaction.retry_count}, skipRetryIncrement=${Boolean(skip_retry_increment)}`,
    );

    // 2. 이미 승인된 거래인지 확인
    if (transaction.status === "confirmed") {
      await conn.rollback();
      return res
        .status(400)
        .json({ message: "이미 승인된 거래입니다.", success: false });
    }

    // 3. 입금 확인 (팝빌 API)
    const startDate = new Date(transaction.created_at);
    startDate.setHours(0, 0, 0, 0); // 당일 00:00부터 조회

    let matched = null;
    try {
      matched = await popbillService.checkPayment(transaction, startDate);
    } catch (error) {
      console.error("[입금 확인 실패]", error);
      await conn.rollback();
      return res.status(500).json({
        success: false,
        message: "입금 확인 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      });
    }

    // 4. 매칭 성공 → 자동 승인
    if (matched) {
      // 중복 매칭 방지 확인
      const isUsed = await popbillService.isTransactionUsed(matched.tid);
      if (isUsed) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: "이미 처리된 입금 내역입니다. 관리자에게 문의해주세요.",
        });
      }

      // 계정 타입별 반영값 업데이트
      const [accounts] = await conn.query(
        "SELECT account_type, deposit_balance, daily_limit, daily_used FROM user_accounts WHERE user_id = ? FOR UPDATE",
        [userId],
      );
      if (accounts.length === 0) {
        await conn.rollback();
        return res.status(404).json({ message: "Account not found." });
      }

      const account = accounts[0];
      const isCorporate = account.account_type === "corporate";

      if (isCorporate) {
        await conn.query(
          "UPDATE user_accounts SET daily_limit = daily_limit + ? WHERE user_id = ?",
          [transaction.amount, userId],
        );
      } else {
        await conn.query(
          "UPDATE user_accounts SET deposit_balance = deposit_balance + ? WHERE user_id = ?",
          [transaction.amount, userId],
        );
      }

      // 거래 상태 업데이트
      await conn.query(
        `UPDATE deposit_transactions 
         SET status = 'confirmed', 
             processed_at = NOW(),
             matched_at = NOW(),
             matched_amount = ?,
             matched_name = ?,
             retry_count = 0
         WHERE id = ?`,
        [matched.accIn, matched.remark2 || matched.remark1, transaction_id],
      );

      // 중복 방지 기록
      await popbillService.markTransactionUsed(
        matched.tid,
        matched,
        "deposit",
        transaction_id,
      );

      // 반영 결과 조회
      const [updatedAccount] = await conn.query(
        "SELECT account_type, deposit_balance, daily_limit, daily_used FROM user_accounts WHERE user_id = ?",
        [userId],
      );
      const latest = updatedAccount[0];

      await conn.commit();

      return res.status(200).json({
        success: true,
        message:
          latest.account_type === "corporate"
            ? "입금 확인 완료! 일일 한도가 증액되었습니다."
            : "입금 확인 완료! 예치금이 충전되었습니다.",
        account_type: latest.account_type,
        new_balance: latest.deposit_balance,
        new_daily_limit: latest.daily_limit,
        new_remaining_limit: latest.daily_limit - latest.daily_used,
      });
    }

    // 5. 매칭 실패 → 재시도 카운트 증가
    if (skip_retry_increment) {
      await conn.rollback();
      return res.status(200).json({
        success: false,
        message: "실시간 확인 중 아직 입금이 매칭되지 않았습니다.",
        status: "not_matched_yet",
      });
    }

    const newRetryCount = transaction.retry_count + 1;

    if (newRetryCount >= 12) {
      // 12회 이상 실패 → 수동 확인 필요
      await conn.query(
        "UPDATE deposit_transactions SET status = 'manual_review', retry_count = ? WHERE id = ?",
        [newRetryCount, transaction_id],
      );
      await conn.commit();

      return res.status(200).json({
        success: false,
        message: "입금 내역을 찾을 수 없습니다. 관리자가 확인 중입니다.",
        status: "manual_review",
      });
    } else {
      // 재시도
      await conn.query(
        "UPDATE deposit_transactions SET retry_count = ? WHERE id = ?",
        [newRetryCount, transaction_id],
      );
      await conn.commit();

      return res.status(200).json({
        success: false,
        message:
          "아직 입금이 확인되지 않았습니다. 잠시 후 자동으로 다시 확인됩니다.",
        retry_count: newRetryCount,
        max_retries: 12,
      });
    }
  } catch (err) {
    await conn.rollback();
    console.error("Error checking payment:", err);
    return res
      .status(500)
      .json({ message: "입금 확인 중 오류가 발생했습니다." });
  } finally {
    conn.release();
  }
});

module.exports = router;
