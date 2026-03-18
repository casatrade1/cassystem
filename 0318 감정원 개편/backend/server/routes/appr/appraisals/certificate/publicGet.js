const express = require("express");

const { pool, sanitizeDisplayModelName } = require("../shared");

const router = express.Router();

// routes/appr/appraisals.js - 감정서 정보 조회 API 수정 (비로그인 공개)
// 감정서 정보 조회 - GET /api/appr/appraisals/certificate/:certificateNumber (공개 조회)
router.get("/certificate/:certificateNumber", async (req, res) => {
  let conn;
  try {
    const certificateNumber = req.params.certificateNumber.toLowerCase(); // 소문자로 변환

    conn = await pool.getConnection();

    // 모든 감정 정보를 공개적으로 제공 (암호화 없음)
    const [rows] = await conn.query(
      `SELECT 
        certificate_number, brand, model_name, category, appraisal_type, 
        created_at, status, result, result_notes, images, appraised_at
      FROM appraisals WHERE certificate_number = ?`,
      [certificateNumber],
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "해당 감정 정보를 찾을 수 없습니다.",
      });
    }

    const appraisal = rows[0];
    const normalizedModelName = sanitizeDisplayModelName(
      appraisal.brand,
      appraisal.model_name,
    );

    // 검증 코드 생성 (간단히 certificate_number의 앞 6자리)
    const verification_code = certificateNumber.substring(0, 6);

    // JSON 데이터 파싱
    let images = null;
    if (appraisal.images) {
      try {
        images = JSON.parse(appraisal.images);
      } catch (error) {
        console.error("이미지 JSON 파싱 오류:", error);
      }
    }

    const responseData = {
      certificate_number: certificateNumber,
      verification_code,
      appraisal: {
        certificate_number: appraisal.certificate_number,
        brand: appraisal.brand,
        model_name: normalizedModelName,
        category: appraisal.category,
        appraisal_type: appraisal.appraisal_type,
        created_at: appraisal.created_at,
        appraised_at: appraisal.appraised_at,
        status: appraisal.status,
        result: appraisal.result,
        result_notes: appraisal.result_notes,
        images: images,
      },
      is_public_access: true,
    };

    res.json({
      success: true,
      certificate: responseData,
    });
  } catch (err) {
    console.error("감정 정보 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "감정 정보 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
