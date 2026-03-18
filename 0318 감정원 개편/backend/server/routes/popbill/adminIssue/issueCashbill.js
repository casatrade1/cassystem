const express = require("express");
const router = express.Router();

const { pool, popbillService, isAdmin } = require("../shared");

/**
 * POST /api/popbill/admin/issue-cashbill
 * 현금영수증 발행 (관리자)
 */
router.post("/admin/issue-cashbill", isAdmin, async (req, res) => {
  const { transaction_id } = req.body;

  if (!transaction_id) {
    return res.status(400).json({ message: "transaction_id가 필요합니다." });
  }

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1. 거래 조회 - email, phone, company_name 사용
    const [transactions] = await conn.query(
      `SELECT dt.*, u.email, u.phone, u.company_name 
       FROM deposit_transactions dt 
       JOIN users u ON dt.user_id = u.id 
       WHERE dt.id = ?`,
      [transaction_id],
    );

    if (transactions.length === 0) {
      await conn.rollback();
      return res.status(404).json({ message: "거래를 찾을 수 없습니다." });
    }

    const transaction = transactions[0];

    // 2. 이미 발행된 문서가 있는지 확인
    const [existing] = await conn.query(
      "SELECT * FROM popbill_documents WHERE related_type = 'deposit' AND related_id = ? AND type = 'cashbill'",
      [transaction_id],
    );

    if (existing.length > 0) {
      await conn.rollback();
      return res.status(400).json({
        message: "이미 발행된 현금영수증이 있습니다.",
        confirmNum: existing[0].confirm_num,
      });
    }

    // 3. 현금영수증 발행 - email, phone, company_name 전달
    let result;
    try {
      result = await popbillService.issueCashbill(
        transaction,
        {
          email: transaction.email,
          phone: transaction.phone,
          company_name: transaction.company_name,
        },
        "예치금 충전",
      );
    } catch (error) {
      await conn.rollback();
      console.error("[현금영수증 발행 실패]", error);
      return res.status(500).json({
        message: "현금영수증 발행 실패",
        error: error.message,
      });
    }

    // 4. DB 저장
    await conn.query(
      `INSERT INTO popbill_documents 
       (type, mgt_key, related_type, related_id, user_id, confirm_num, amount, status) 
       VALUES ('cashbill', ?, 'deposit', ?, ?, ?, ?, 'issued')`,
      [
        result.mgtKey,
        transaction_id,
        transaction.user_id,
        result.confirmNum,
        transaction.amount,
      ],
    );

    await conn.commit();

    res.status(200).json({
      success: true,
      message: "현금영수증이 발행되었습니다.",
      confirmNum: result.confirmNum,
      mgtKey: result.mgtKey,
    });
  } catch (err) {
    await conn.rollback();
    console.error("Error issuing cashbill:", err);
    res
      .status(500)
      .json({ message: "현금영수증 발행 중 오류가 발생했습니다." });
  } finally {
    conn.release();
  }
});

module.exports = router;
