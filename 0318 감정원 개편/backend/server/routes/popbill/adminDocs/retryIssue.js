const express = require("express");

const { pool, popbillService, isAdmin } = require("../shared");

const router = express.Router();

/**
 * POST /api/popbill/admin/retry-issue/:id
 * 실패한 문서 재발행 (관리자)
 */
router.post("/admin/retry-issue/:id", isAdmin, async (req, res) => {
  const documentId = req.params.id;

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1. 문서 조회
    const [docs] = await conn.query(
      "SELECT * FROM popbill_documents WHERE id = ?",
      [documentId],
    );

    if (docs.length === 0) {
      await conn.rollback();
      return res.status(404).json({ message: "문서를 찾을 수 없습니다." });
    }

    const doc = docs[0];

    // 2. 관련 데이터 조회
    let result;
    if (doc.related_type === "deposit") {
      // 예치금 거래
      const [transactions] = await conn.query(
        `SELECT dt.*, u.email, u.phone, u.company_name 
         FROM deposit_transactions dt 
         JOIN users u ON dt.user_id = u.id 
         WHERE dt.id = ?`,
        [doc.related_id],
      );

      if (transactions.length === 0) {
        await conn.rollback();
        return res.status(404).json({ message: "거래를 찾을 수 없습니다." });
      }

      const transaction = transactions[0];

      if (doc.type === "cashbill") {
        result = await popbillService.issueCashbill(
          transaction,
          {
            email: transaction.email,
            phone: transaction.phone,
            company_name: transaction.company_name,
          },
          "예치금 충전",
        );

        // 기존 문서 업데이트
        await conn.query(
          `UPDATE popbill_documents 
           SET mgt_key = ?, confirm_num = ?, status = 'issued', error_message = NULL, created_at = NOW() 
           WHERE id = ?`,
          [result.mgtKey, result.confirmNum, documentId],
        );
      }
    } else if (doc.related_type === "settlement") {
      // 정산
      const [settlements] = await conn.query(
        `SELECT ds.*, u.business_number, u.company_name, u.email, u.phone
         FROM daily_settlements ds 
         JOIN users u ON ds.user_id = u.id 
         WHERE ds.id = ?`,
        [doc.related_id],
      );

      if (settlements.length === 0) {
        await conn.rollback();
        return res.status(404).json({ message: "정산을 찾을 수 없습니다." });
      }

      const settlement = settlements[0];

      if (doc.type === "taxinvoice") {
        if (!settlement.business_number) {
          await conn.rollback();
          return res
            .status(400)
            .json({ message: "사업자등록번호가 등록되지 않았습니다." });
        }

        result = await popbillService.issueTaxinvoice(
          settlement,
          {
            business_number: settlement.business_number,
            company_name: settlement.company_name,
            email: settlement.email,
          },
          "입찰결과 정산",
        );

        // 기존 문서 업데이트
        await conn.query(
          `UPDATE popbill_documents 
           SET mgt_key = ?, confirm_num = ?, status = 'issued', error_message = NULL, created_at = NOW() 
           WHERE id = ?`,
          [result.invoicerMgtKey, result.ntsConfirmNum, documentId],
        );
      } else if (doc.type === "cashbill") {
        const transactionData = {
          id: settlement.id,
          amount: settlement.final_amount,
          user_id: settlement.user_id,
          processed_at: new Date(),
        };

        result = await popbillService.issueCashbill(
          transactionData,
          {
            email: settlement.email,
            phone: settlement.phone,
            company_name: settlement.company_name,
          },
          "입찰결과 정산",
        );

        // 기존 문서 업데이트
        await conn.query(
          `UPDATE popbill_documents 
           SET mgt_key = ?, confirm_num = ?, status = 'issued', error_message = NULL, created_at = NOW() 
           WHERE id = ?`,
          [result.mgtKey, result.confirmNum, documentId],
        );
      }
    }

    await conn.commit();

    res.status(200).json({
      success: true,
      message: "문서가 성공적으로 재발행되었습니다.",
      confirmNum: result.confirmNum || result.ntsConfirmNum,
      mgtKey: result.mgtKey || result.invoicerMgtKey,
    });
  } catch (err) {
    await conn.rollback();
    console.error("Error retrying document issue:", err);

    // 실패 시 에러 메시지 업데이트
    try {
      await pool.query(
        "UPDATE popbill_documents SET error_message = ? WHERE id = ?",
        [err.message, documentId],
      );
    } catch (updateErr) {
      console.error("Error updating error message:", updateErr);
    }

    res.status(500).json({
      message: "문서 재발행 중 오류가 발생했습니다.",
      error: err.message,
    });
  } finally {
    conn.release();
  }
});

module.exports = router;
