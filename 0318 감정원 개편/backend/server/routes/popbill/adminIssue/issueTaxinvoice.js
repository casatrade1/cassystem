const express = require("express");
const router = express.Router();

const { pool, popbillService, isAdmin } = require("../shared");

/**
 * POST /api/popbill/admin/issue-taxinvoice
 * 세금계산서 발행 (관리자)
 */
router.post("/admin/issue-taxinvoice", isAdmin, async (req, res) => {
  const { settlement_id } = req.body;

  if (!settlement_id) {
    return res.status(400).json({ message: "settlement_id가 필요합니다." });
  }

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1. 정산 조회 - business_number, company_name, email 사용
    const [settlements] = await conn.query(
      `SELECT ds.*, u.business_number, u.company_name, u.email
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

    // 2. 사업자 정보 확인
    if (!settlement.business_number) {
      await conn.rollback();
      return res.status(400).json({
        message:
          "사업자등록번호가 등록되지 않았습니다. 사용자 정보를 먼저 등록해주세요.",
      });
    }

    if (!settlement.company_name) {
      await conn.rollback();
      return res.status(400).json({
        message: "회사명(상호)이 등록되지 않았습니다.",
      });
    }

    // 3. 이미 발행된 문서가 있는지 확인
    const [existing] = await conn.query(
      "SELECT * FROM popbill_documents WHERE related_type = 'settlement' AND related_id = ? AND type = 'taxinvoice' AND status = 'issued'",
      [settlement_id],
    );

    if (existing.length > 0) {
      await conn.rollback();
      return res.status(400).json({
        message: "이미 발행된 세금계산서가 있습니다.",
        ntsConfirmNum: existing[0].confirm_num,
      });
    }

    // 4. 세금계산서 발행 - business_number, company_name, email 전달
    let result;
    try {
      result = await popbillService.issueTaxinvoice(
        settlement,
        {
          business_number: settlement.business_number,
          company_name: settlement.company_name,
          email: settlement.email,
        },
        "입찰결과 정산",
      );
    } catch (error) {
      await conn.rollback();
      console.error("[세금계산서 발행 실패]", error);
      return res.status(500).json({
        message: "세금계산서 발행 실패",
        error: error.message,
      });
    }

    // 5. DB 저장
    await conn.query(
      `INSERT INTO popbill_documents 
       (type, mgt_key, related_type, related_id, user_id, confirm_num, amount, status) 
       VALUES ('taxinvoice', ?, 'settlement', ?, ?, ?, ?, 'issued')`,
      [
        result.invoicerMgtKey,
        settlement_id,
        settlement.user_id,
        result.ntsConfirmNum,
        settlement.final_amount,
      ],
    );

    await conn.commit();

    res.status(200).json({
      success: true,
      message: "세금계산서가 발행되었습니다.",
      ntsConfirmNum: result.ntsConfirmNum,
      mgtKey: result.invoicerMgtKey,
    });
  } catch (err) {
    await conn.rollback();
    console.error("Error issuing taxinvoice:", err);
    res
      .status(500)
      .json({ message: "세금계산서 발행 중 오류가 발생했습니다." });
  } finally {
    conn.release();
  }
});

module.exports = router;
