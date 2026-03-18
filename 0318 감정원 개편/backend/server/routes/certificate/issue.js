const express = require("express");
const router = express.Router();
const { v4: uuidv4 } = require("uuid");

const {
  pool,
  isAuthenticated,
  generateCertificateNumber,
} = require("./shared");

// 3.2.1 감정서 발급 신청
router.post("/issue", isAuthenticated, async (req, res) => {
  const { appraisal_id, type, delivery_info, payment_info } = req.body;
  const user_id = req.session.user.id;

  if (!appraisal_id || !type) {
    return res.status(400).json({
      success: false,
      message: "필수 정보(감정 ID, 발급 유형)가 누락되었습니다.",
      code: "INVALID_INPUT",
    });
  }
  if (type === "physical" && !delivery_info) {
    return res.status(400).json({
      success: false,
      message: "실물 감정서 발급 시 배송 정보는 필수입니다.",
      code: "INVALID_INPUT",
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [appraisalRows] = await conn.query(
      "SELECT id, result, brand FROM appraisals WHERE id = ? AND status = 'completed'",
      [appraisal_id],
    );
    if (appraisalRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        message:
          "유효한 감정 건을 찾을 수 없거나 아직 감정이 완료되지 않았습니다.",
        code: "APPRAISAL_NOT_FOUND_OR_PENDING",
      });
    }
    const appraisal = appraisalRows[0];
    if (appraisal.result === "pending" || appraisal.result === "uncertain") {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: `감정 결과가 '${appraisal.result}'이므로 감정서를 발급할 수 없습니다.`,
        code: "CANNOT_ISSUE_CERTIFICATE",
      });
    }

    const [existingCert] = await conn.query(
      "SELECT id FROM certificates WHERE appraisal_id = ?",
      [appraisal_id],
    );
    if (existingCert.length > 0) {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        message: "이미 해당 감정 건에 대한 감정서가 존재합니다.",
        code: "CERTIFICATE_ALREADY_EXISTS",
      });
    }

    const certificateId = uuidv4();
    const certificate_number = await generateCertificateNumber(
      conn,
      appraisal.brand,
    );
    const verification_code = uuidv4().replace(/-/g, "").substring(0, 12); // 더 긴 유니크 코드로 변경
    const initialStatus = payment_info ? "pending_issuance" : "pending_payment";

    const sql = `
      INSERT INTO certificates (
        id, appraisal_id, certificate_number, user_id, type, status, 
        verification_code, delivery_info, payment_info, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
    `;
    await conn.query(sql, [
      certificateId,
      appraisal_id,
      certificate_number,
      user_id,
      type,
      initialStatus,
      verification_code,
      delivery_info ? JSON.stringify(delivery_info) : null,
      payment_info ? JSON.stringify(payment_info) : null,
    ]);

    await conn.commit();
    res.status(201).json({
      success: true,
      message: "감정서 발급 신청이 완료되었습니다.",
      certificate: {
        id: certificateId,
        certificate_number: certificate_number,
        appraisal_id: appraisal_id,
        type: type,
        status: initialStatus,
      },
    });
  } catch (error) {
    if (conn) await conn.rollback();
    console.error("감정서 발급 신청 중 오류:", error);
    res.status(500).json({
      success: false,
      message: "감정서 발급 신청 중 오류가 발생했습니다.",
      code: "SERVER_ERROR",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

