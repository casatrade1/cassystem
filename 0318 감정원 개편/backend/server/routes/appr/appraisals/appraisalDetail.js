const express = require("express");
const router = express.Router();

const { pool, isAuthenticated, sanitizeDisplayModelName } = require("./shared");

// 감정 상세 조회 - GET /api/appr/appraisals/:certificate_number (로그인 필요)
router.get("/:certificate_number", isAuthenticated, async (req, res) => {
  let conn;
  try {
    const certificate_number = req.params.certificate_number;
    const user_id = req.session.user.id;

    conn = await pool.getConnection();

    const [rows] = await conn.query(
      `SELECT * FROM appraisals WHERE certificate_number = ? AND user_id = ?`,
      [certificate_number, user_id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "해당 감정 정보를 찾을 수 없거나 접근 권한이 없습니다.",
      });
    }

    // JSON 데이터 파싱
    const appraisal = rows[0];
    appraisal.model_name = sanitizeDisplayModelName(
      appraisal.brand,
      appraisal.model_name,
    );
    if (appraisal.components_included) {
      appraisal.components_included = JSON.parse(appraisal.components_included);
    }
    if (appraisal.delivery_info) {
      appraisal.delivery_info = JSON.parse(appraisal.delivery_info);
    }
    if (appraisal.images) {
      appraisal.images = JSON.parse(appraisal.images);
    }

    res.json({
      success: true,
      appraisal,
    });
  } catch (err) {
    console.error("감정 상세 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "감정 상세 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
