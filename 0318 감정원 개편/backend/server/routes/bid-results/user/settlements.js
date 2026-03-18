const express = require("express");
const router = express.Router();

const { pool } = require("./shared");

/**
 * POST /api/bid-results/settlements/:id/pay
 * [기업 회원 전용] 정산 결제 요청 (입금 완료 통보)
 * 상태 변경: unpaid -> pending
 */
router.post("/settlements/:id/pay", async (req, res) => {
  const settlementId = req.params.id;
  const { depositorName } = req.body;

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  if (!depositorName || depositorName.trim() === "") {
    return res.status(400).json({ message: "입금자명을 입력해주세요." });
  }

  const userId = req.session.user.id;
  const connection = await pool.getConnection();

  try {
    // 1. 본인의 정산 내역인지, 기업 회원인지, 미결제 상태인지 확인
    const [settlements] = await connection.query(
      `SELECT s.*, ua.account_type 
       FROM daily_settlements s
       JOIN user_accounts ua ON s.user_id = ua.user_id
       WHERE s.id = ? AND s.user_id = ?`,
      [settlementId, userId],
    );

    if (settlements.length === 0) {
      return res.status(404).json({ message: "Settlement not found" });
    }

    const settlement = settlements[0];

    // 기업 회원이 아니거나, 이미 결제된 경우 체크
    if (settlement.payment_status !== "unpaid") {
      return res.status(400).json({
        message: "Invalid status for payment request",
        current_status: settlement.payment_status,
      });
    }

    // 2. 상태 업데이트 (unpaid -> pending)
    await connection.query(
      `UPDATE daily_settlements 
       SET payment_status = 'pending', payment_method = 'manual', depositor_name = ? 
       WHERE id = ?`,
      [depositorName.trim(), settlementId],
    );

    res.json({
      message: "Payment request submitted successfully",
      status: "pending",
    });
  } catch (err) {
    console.error("Payment request error:", err);
    res.status(500).json({ message: "Error processing payment request" });
  } finally {
    connection.release();
  }
});

module.exports = router;
