const express = require("express");
const router = express.Router();

const { pool, isAuthenticated } = require("./shared");

/**
 * GET /api/deposits/balance
 * 예치금/한도 잔액 조회
 */
router.get("/balance", isAuthenticated, async (req, res) => {
  const userId = req.session.user.id;

  try {
    const [accounts] = await pool.query(
      `SELECT account_type, deposit_balance, daily_limit, daily_used, limit_reset_date
      FROM user_accounts 
      WHERE user_id = ?`,
      [userId],
    );

    if (accounts.length === 0) {
      return res.status(404).json({ message: "Account not found" });
    }

    const account = accounts[0];

    // 기업 회원의 경우 남은 한도 계산
    const remaining_limit =
      account.account_type === "corporate"
        ? account.daily_limit - account.daily_used
        : null;

    res.json({
      account_type: account.account_type,
      deposit_balance:
        account.account_type === "individual" ? account.deposit_balance : null,
      daily_limit:
        account.account_type === "corporate" ? account.daily_limit : null,
      daily_used:
        account.account_type === "corporate" ? account.daily_used : null,
      remaining_limit,
      limit_reset_date:
        account.account_type === "corporate" ? account.limit_reset_date : null,
    });
  } catch (err) {
    console.error("Balance inquiry error:", err);
    res.status(500).json({
      message: "Balance inquiry failed",
      error: err.message,
    });
  }
});

/**
 * GET /api/deposits/transactions
 * 예치금 거래 내역 조회
 */
router.get("/transactions", isAuthenticated, async (req, res) => {
  const userId = req.session.user.id;
  const { page = 1, limit = 20 } = req.query;

  const offset = (parseInt(page) - 1) * parseInt(limit);

  try {
    // 총 개수 조회
    const [countResult] = await pool.query(
      `SELECT COUNT(*) as total FROM deposit_transactions WHERE user_id = ?`,
      [userId],
    );

    const total = countResult[0].total;

    // 거래 내역 조회 (개발 문서: type, balance_after, related_type, related_id, bank_tran_id, status)
    const [transactions] = await pool.query(
      `SELECT id, type, amount, balance_after, status, admin_memo, 
              related_type, related_id, bank_tran_id, description, created_at
      FROM deposit_transactions 
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?`,
      [userId, parseInt(limit), offset],
    );

    res.json({
      transactions,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        total_pages: Math.ceil(total / parseInt(limit)),
      },
    });
  } catch (err) {
    console.error("Transaction history inquiry error:", err);
    res.status(500).json({
      message: "Transaction history inquiry failed",
      error: err.message,
    });
  }
});

module.exports = router;

