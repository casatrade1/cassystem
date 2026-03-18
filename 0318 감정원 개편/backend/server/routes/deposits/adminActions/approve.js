const express = require("express");

const { pool, isAdmin } = require("../shared");

const router = express.Router();

/**
 * POST /api/deposits/admin/approve/:id
 * 관리자: 충전/환불 승인
 * - 충전 승인 시 현금영수증 자동 발행
 */
router.post("/admin/approve/:id", isAdmin, async (req, res) => {
  const transactionId = req.params.id;
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 1. 트랜잭션 및 사용자 정보 조회 (pending 또는 manual_review 상태)
    const [txs] = await connection.query(
      `SELECT dt.*, u.email, u.phone, u.company_name, ua.account_type
       FROM deposit_transactions dt
       JOIN users u ON dt.user_id = u.id
       JOIN user_accounts ua ON ua.user_id = dt.user_id
       WHERE dt.id = ? AND dt.status IN ('pending', 'manual_review')
       FOR UPDATE`,
      [transactionId],
    );

    if (txs.length === 0) {
      await connection.rollback();
      return res
        .status(404)
        .json({ message: "대기 중인 요청을 찾을 수 없습니다." });
    }

    const tx = txs[0];

    // 2. 유형별 처리
    if (tx.type === "charge") {
      if (tx.account_type === "corporate") {
        // 기업 회원 충전 승인: 일일 한도 증액
        await connection.query(
          `UPDATE user_accounts SET daily_limit = daily_limit + ? WHERE user_id = ?`,
          [tx.amount, tx.user_id],
        );
      } else {
        // 개인 회원 충전 승인: 예치금 증가
        await connection.query(
          `UPDATE user_accounts SET deposit_balance = deposit_balance + ? WHERE user_id = ?`,
          [tx.amount, tx.user_id],
        );
      }
    }
    // 환불 승인: 이미 선차감했으므로 잔액 변경 없음 (상태만 변경)

    // 3. 현재 잔액 조회 및 트랜잭션 업데이트
    const [account] = await connection.query(
      `SELECT deposit_balance, daily_limit FROM user_accounts WHERE user_id = ?`,
      [tx.user_id],
    );

    await connection.query(
      `UPDATE deposit_transactions 
       SET status = 'confirmed', balance_after = ?, processed_at = NOW() 
       WHERE id = ?`,
      [
        tx.account_type === "corporate"
          ? account[0].daily_limit
          : account[0].deposit_balance,
        transactionId,
      ],
    );

    await connection.commit();

    // 4. 충전 승인 시 현금영수증 자동 발행 (별도 처리)
    let documentIssueResult = null;
    if (tx.type === "charge") {
      try {
        const popbillService = require("../../../utils/popbill");

        // 이미 발행된 문서가 있는지 확인
        const [existingDocs] = await pool.query(
          "SELECT * FROM popbill_documents WHERE related_type = 'deposit' AND related_id = ? AND status = 'issued'",
          [transactionId],
        );

        if (existingDocs.length === 0) {
          console.log(
            `[자동 발행] 현금영수증 발행 시작 (예치금 거래 ID: ${transactionId})`,
          );

          const cashResult = await popbillService.issueCashbill(
            tx,
            {
              email: tx.email,
              phone: tx.phone,
              company_name: tx.company_name,
            },
            "예치금 충전",
          );

          // DB 저장
          await pool.query(
            `INSERT INTO popbill_documents 
             (type, mgt_key, related_type, related_id, user_id, confirm_num, amount, status, created_at) 
             VALUES ('cashbill', ?, 'deposit', ?, ?, ?, ?, 'issued', NOW())`,
            [
              cashResult.mgtKey,
              transactionId,
              tx.user_id,
              cashResult.confirmNum,
              tx.amount,
            ],
          );

          documentIssueResult = {
            type: "cashbill",
            status: "issued",
            confirmNum: cashResult.confirmNum,
            mgtKey: cashResult.mgtKey,
          };

          console.log(
            `✅ 현금영수증 자동 발행 완료 (승인번호: ${cashResult.confirmNum})`,
          );
        } else {
          console.log(
            `[자동 발행] 이미 발행된 문서 존재 (예치금 거래 ID: ${transactionId})`,
          );
          documentIssueResult = {
            status: "already_issued",
            existing: existingDocs[0],
          };
        }
      } catch (error) {
        // 발행 실패 시 DB에 실패 상태 기록
        console.error(
          `❌ 현금영수증 자동 발행 실패 (예치금 거래 ID: ${transactionId}):`,
          error.message,
        );

        const mgtKey = `CASHBILL-FAILED-${transactionId}-${Date.now()}`;

        try {
          await pool.query(
            `INSERT INTO popbill_documents 
             (type, mgt_key, related_type, related_id, user_id, amount, status, error_message, created_at) 
             VALUES ('cashbill', ?, 'deposit', ?, ?, ?, 'failed', ?, NOW())`,
            [mgtKey, transactionId, tx.user_id, tx.amount, error.message],
          );
        } catch (dbError) {
          console.error(
            `❌ 발행 실패 기록 저장 오류 (예치금 거래 ID: ${transactionId}):`,
            dbError.message,
          );
        }

        documentIssueResult = {
          type: "cashbill",
          status: "failed",
          error: error.message,
        };
      }
    }

    res.json({
      message: "승인 처리되었습니다.",
      document_issue: documentIssueResult,
    });
  } catch (err) {
    await connection.rollback();
    console.error("Approve error:", err);
    res.status(500).json({ message: "Error approving transaction" });
  } finally {
    connection.release();
  }
});

module.exports = router;
