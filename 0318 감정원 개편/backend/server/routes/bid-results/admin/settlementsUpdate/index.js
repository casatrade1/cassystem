const express = require("express");

const {
  issueSettlementDocumentsIfNeeded,
} = require("../../../../services/bidResults/issueSettlementDocuments");
const { pool, isAdmin } = require("../shared");
const { logAdminActivity } = require("../../../../utils/adminActivityLogger");

const router = express.Router();

/**
 * PUT /api/bid-results/admin/settlements/:id
 * 정산 수동 처리 (입금자명, 입금액 기반)
 * - 부분 결제 지원 (누적)
 * - 입금액 미입력 시 남은 금액 전액 처리
 * - 완납 시 자동으로 'paid' 상태로 변경
 * - 완납 시 세금계산서/현금영수증 자동 발행
 */
router.put("/admin/settlements/:id", isAdmin, async (req, res) => {
  const settlementId = req.params.id;
  const { depositor_name, payment_amount, admin_memo } = req.body;

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 1. 현재 정산 정보 및 사용자 정보 조회
    const [settlements] = await connection.query(
      `SELECT ds.*, u.business_number, u.company_name, u.email, u.phone
       FROM daily_settlements ds
       JOIN users u ON ds.user_id = u.id
       WHERE ds.id = ?`,
      [settlementId],
    );

    if (settlements.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: "Settlement not found" });
    }

    const settlement = settlements[0];
    const finalAmount = Number(settlement.final_amount);
    const currentCompletedAmount = Number(settlement.completed_amount || 0);
    const remainingAmount = finalAmount - currentCompletedAmount;

    // 2. 입금액 결정 (미입력 시 남은 금액 전액)
    const paymentAmount = payment_amount
      ? Number(payment_amount)
      : remainingAmount;

    // 3. 유효성 검사
    if (paymentAmount <= 0) {
      await connection.rollback();
      return res.status(400).json({ message: "입금액은 0보다 커야 합니다." });
    }

    if (paymentAmount > remainingAmount) {
      await connection.rollback();
      return res.status(400).json({
        message: `입금액(${paymentAmount.toLocaleString()}원)이 남은 금액(${remainingAmount.toLocaleString()}원)을 초과할 수 없습니다.`,
      });
    }

    // 4. 결제액 누적 계산
    const newCompletedAmount = currentCompletedAmount + paymentAmount;

    // 5. 정산 상태 자동 결정
    const isFullyPaid = newCompletedAmount >= finalAmount;

    let newPaymentStatus;
    if (isFullyPaid) {
      newPaymentStatus = "paid"; // 완납
    } else if (newCompletedAmount > 0) {
      newPaymentStatus = "pending"; // 부분 입금
    } else {
      newPaymentStatus = "unpaid"; // 미결제
    }

    // 6. 업데이트 쿼리 구성
    const updates = [
      "completed_amount = ?",
      "payment_status = ?",
      "payment_method = 'manual'",
    ];
    const params = [newCompletedAmount, newPaymentStatus];

    // 입금자명 업데이트 (제공된 경우)
    if (depositor_name !== undefined && depositor_name.trim() !== "") {
      updates.push("depositor_name = ?");
      params.push(depositor_name.trim());
    }

    // 관리자 메모 업데이트
    if (admin_memo !== undefined) {
      updates.push("admin_memo = ?");
      params.push(admin_memo);
    }

    // 완납 시 paid_at 기록
    if (newPaymentStatus === "paid") {
      updates.push("paid_at = NOW()");
    }

    params.push(settlementId);

    // 7. 데이터베이스 업데이트
    await connection.query(
      `UPDATE daily_settlements SET ${updates.join(", ")} WHERE id = ?`,
      params,
    );

    // 8. 업데이트된 데이터 조회
    const [updated] = await connection.query(
      "SELECT * FROM daily_settlements WHERE id = ?",
      [settlementId],
    );

    await connection.commit();

    console.log(
      `[정산 처리] ID: ${settlementId}, 입금: ${paymentAmount.toLocaleString()}원, 누적: ${newCompletedAmount.toLocaleString()}원/${finalAmount.toLocaleString()}원, 상태: ${newPaymentStatus}`,
    );

    // 9. 완납 시 세금계산서/현금영수증 자동 발행 (별도 처리)
    const documentIssueResult = await issueSettlementDocumentsIfNeeded({
      pool,
      settlement,
      settlementId,
      finalAmount,
      isFullyPaid,
    });

    res.json({
      message: "정산 처리가 완료되었습니다.",
      settlement: updated[0],
      payment_info: {
        payment_amount: paymentAmount,
        previous_completed: currentCompletedAmount,
        new_completed: newCompletedAmount,
        remaining: finalAmount - newCompletedAmount,
        status: newPaymentStatus,
      },
      document_issue: documentIssueResult,
    });
  } catch (err) {
    await connection.rollback();
    console.error("Error processing settlement:", err);
    res.status(500).json({
      message: "정산 처리 중 오류가 발생했습니다.",
      error: err.message,
    });
  } finally {
    connection.release();
  }
});

module.exports = router;
