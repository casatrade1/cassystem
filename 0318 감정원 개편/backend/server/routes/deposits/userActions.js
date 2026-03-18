const express = require("express");
const router = express.Router();

const { pool, isAuthenticated } = require("./shared");

/**
 * POST /api/deposits/charge
 * 예치금 충전/보증금 한도 증액 신청
 * - 개인 회원: 예치금 충전
 * - 기업 회원: 일일 한도 증액
 */
router.post("/charge", isAuthenticated, async (req, res) => {
  const userId = req.session.user.id;
  const { amount, depositorName } = req.body;

  if (!amount || amount <= 0) {
    return res.status(400).json({ message: "Invalid amount" });
  }

  if (!depositorName || depositorName.trim() === "") {
    return res.status(400).json({ message: "입금자명을 입력해주세요." });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 1. 회원 계정 타입 확인
    const [accounts] = await connection.query(
      `SELECT account_type FROM user_accounts WHERE user_id = ?`,
      [userId],
    );

    if (accounts.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: "Account not found" });
    }

    const isCorporate = accounts[0].account_type === "corporate";

    // 2. 거래 내역에 'pending' 상태로 기록 (잔액 변경 없음)
    const [result] = await connection.query(
      `INSERT INTO deposit_transactions 
      (user_id, type, amount, status, related_type, description, depositor_name, created_at)
      VALUES (?, 'charge', ?, 'pending', 'charge_request', ?, ?, NOW())`,
      [
        userId,
        amount,
        `${isCorporate ? "한도 증액" : "충전"} 요청: ₩${amount.toLocaleString()}`,
        depositorName.trim(),
      ],
    );

    await connection.commit();

    res.status(200).json({
      message: isCorporate
        ? "증액 요청이 접수되었습니다. 입금 확인 후 한도가 반영됩니다."
        : "충전 요청이 접수되었습니다. 입금 확인 후 예치금이 반영됩니다.",
      transactionId: result.insertId,
      accountType: accounts[0].account_type,
    });
  } catch (err) {
    await connection.rollback();
    console.error("Charge request error:", err);
    res.status(500).json({ message: "Internal server error" });
  } finally {
    connection.release();
  }
});

/**
 * POST /api/deposits/refund
 * 예치금 환불 신청 (개인 회원) -> [변경] 즉시 차감(Holding), Pending 상태 기록
 */
router.post("/refund", isAuthenticated, async (req, res) => {
  const userId = req.session.user.id;
  const { amount, depositorName } = req.body;

  if (!amount || amount <= 0) {
    return res.status(400).json({ message: "Invalid amount" });
  }

  if (!depositorName || depositorName.trim() === "") {
    return res
      .status(400)
      .json({ message: "입금자명(예금주명)을 입력해주세요." });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 1. 잔액 확인
    const [accounts] = await connection.query(
      `SELECT deposit_balance, account_type FROM user_accounts WHERE user_id = ? FOR UPDATE`,
      [userId],
    );

    if (accounts.length === 0 || accounts[0].account_type !== "individual") {
      await connection.rollback();
      return res.status(400).json({ message: "Invalid account" });
    }

    if (accounts[0].deposit_balance < amount) {
      await connection.rollback();
      return res.status(400).json({ message: "잔액이 부족합니다." });
    }

    // 2. 예치금 선차감 (Holding)
    await connection.query(
      `UPDATE user_accounts SET deposit_balance = deposit_balance - ? WHERE user_id = ?`,
      [amount, userId],
    );

    // 3. 차감 후 잔액 조회
    const [updatedAccount] = await connection.query(
      `SELECT deposit_balance FROM user_accounts WHERE user_id = ?`,
      [userId],
    );
    const balanceAfter = updatedAccount[0].deposit_balance;

    // 4. 거래 내역에 'pending' 상태로 기록
    await connection.query(
      `INSERT INTO deposit_transactions 
      (user_id, type, amount, balance_after, status, related_type, description, depositor_name, created_at)
      VALUES (?, 'refund', ?, ?, 'pending', 'refund_request', ?, ?, NOW())`,
      [
        userId,
        amount,
        balanceAfter,
        `환불 요청(대기): ₩${amount.toLocaleString()}`,
        depositorName.trim(),
      ],
    );

    await connection.commit();

    res.status(200).json({
      message: "환불 요청이 접수되었습니다. (금액 홀딩됨)",
      balanceAfter,
    });
  } catch (err) {
    await connection.rollback();
    console.error("Refund request error:", err);
    res.status(500).json({ message: "Internal server error" });
  } finally {
    connection.release();
  }
});

module.exports = router;
