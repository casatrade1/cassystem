const express = require("express");
const router = express.Router();

const { pool, popbillService, isAdmin } = require("../shared");

/**
 * POST /api/popbill/admin/issue-cashbill-settlement
 * 현금영수증 발행 (정산용) - 관리자
 */
router.post("/admin/issue-cashbill-settlement", isAdmin, async (req, res) => {
  const { settlement_id } = req.body;

  if (!settlement_id) {
    return res.status(400).json({ message: "settlement_id가 필요합니다." });
  }

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1. 정산 조회 - email, phone, company_name 사용
    const [settlements] = await conn.query(
      `SELECT ds.*, u.email, u.phone, u.company_name 
       FROM daily_settlements ds 
       JOIN users u ON ds.user_id = u.id 
       WHERE ds.id = ?`,
      [settlement_id],
    );

    if (settlements.length === 0) {
      await conn.rollback();
      return res.status(404).json({ message: "정산을 찾을 수 없습니다." });
    }

    const settlement = settlements[0];

    // 2. 이미 발행된 문서가 있는지 확인
    const [existing] = await conn.query(
      "SELECT * FROM popbill_documents WHERE related_type = 'settlement' AND related_id = ? AND type = 'cashbill' AND status = 'issued'",
      [settlement_id],
    );

    if (existing.length > 0) {
      await conn.rollback();
      return res.status(400).json({
        message: "이미 발행된 현금영수증이 있습니다.",
        confirmNum: existing[0].confirm_num,
      });
    }

    // 3. 현금영수증 발행 - 정산 데이터를 트랜잭션 형식으로 변환
    const transactionData = {
      id: settlement_id,
      amount: settlement.final_amount,
      user_id: settlement.user_id,
      processed_at: settlement.paid_at || new Date(),
    };

    let result;
    try {
      result = await popbillService.issueCashbill(
        transactionData,
        {
          email: settlement.email,
          phone: settlement.phone,
          company_name: settlement.company_name,
        },
        "입찰결과 정산",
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
       VALUES ('cashbill', ?, 'settlement', ?, ?, ?, ?, 'issued')`,
      [
        result.mgtKey,
        settlement_id,
        settlement.user_id,
        result.confirmNum,
        settlement.final_amount,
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
