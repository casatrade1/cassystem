const express = require("express");

const {
  pool,
  isAuthenticated,
  sanitizeDisplayModelName,
} = require("../shared");

const router = express.Router();

// 감정서 상세 정보 조회 - GET /api/appr/appraisals/certificate/:certificateNumber/detail (로그인 필요)
router.get(
  "/certificate/:certificateNumber/detail",
  isAuthenticated,
  async (req, res) => {
    let conn;
    try {
      const certificateNumber = req.params.certificateNumber;
      const user_id = req.session.user.id;

      conn = await pool.getConnection();

      // 로그인한 사용자의 감정 내역만 조회 가능
      const [rows] = await conn.query(
        `SELECT 
        id, brand, model_name, category, appraisal_type, 
        result, result_notes, images, appraised_at, certificate_number, status,
        remarks, product_link, platform, purchase_year, components_included, delivery_info
      FROM appraisals WHERE certificate_number = ? AND user_id = ?`,
        [certificateNumber, user_id],
      );

      if (rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 감정서를 찾을 수 없거나 접근 권한이 없습니다.",
        });
      }

      const appraisal = rows[0];
      appraisal.model_name = sanitizeDisplayModelName(
        appraisal.brand,
        appraisal.model_name,
      );

      // JSON 데이터 파싱
      if (appraisal.images) {
        appraisal.images = JSON.parse(appraisal.images);
      }
      if (appraisal.components_included) {
        appraisal.components_included = JSON.parse(
          appraisal.components_included,
        );
      }
      if (appraisal.delivery_info) {
        appraisal.delivery_info = JSON.parse(appraisal.delivery_info);
      }

      // 검증 코드 생성 (간단히 certificate_number의 앞 6자리)
      const verification_code = certificateNumber.substring(0, 6);

      res.json({
        success: true,
        certificate: {
          certificate_number: certificateNumber,
          issued_date: appraisal.appraised_at,
          verification_code,
          appraisal,
        },
      });
    } catch (err) {
      console.error("감정서 상세 정보 조회 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "감정서 상세 정보 조회 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
