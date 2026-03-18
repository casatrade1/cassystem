const express = require("express");

const { pool, isAdmin } = require("../shared");

const router = express.Router();

/**
 * POST /api/deposits/admin/reject/:id
 * 관리자: 충전/환불 거절
 */
router.post("/admin/reject/:id", isAdmin, async (req, res) => {
  const transactionId = req.params.id;
  const { reason } = req.body;
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [txs] = await connection.query(
      `SELECT * FROM deposit_transactions WHERE id = ? AND status IN ('pending', 'manual_review') FOR UPDATE`,
      [transactionId],
    );

    if (txs.length === 0) {
      await connection.rollback();
      return res
        .status(404)
        .json({ message: "대기 중인 요청을 찾을 수 없습니다." });
    }

    const tx = txs[0];

    // 유형별 처리
    if (tx.type === "charge") {
      // 충전 거절: 아무것도 안 함 (잔액 변경 없었음)
    } else if (tx.type === "refund") {
      // 환불 거절: 선차감했던 금액 원복
      await connection.query(
        `UPDATE user_accounts SET deposit_balance = deposit_balance + ? WHERE user_id = ?`,
        [tx.amount, tx.user_id],
      );
    }

    // 트랜잭션 상태 업데이트
    await connection.query(
      `UPDATE deposit_transactions 
       SET status = 'rejected', admin_memo = ?, processed_at = NOW() 
       WHERE id = ?`,
      [reason || "관리자 거절", transactionId],
    );

    await connection.commit();
    res.json({ message: "거절 처리되었습니다." });
  } catch (err) {
    await connection.rollback();
    console.error("Reject error:", err);
    res.status(500).json({ message: "Error rejecting transaction" });
  } finally {
    connection.release();
  }
});

module.exports = router;
