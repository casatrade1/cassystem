const express = require("express");

const router = express.Router();
const { pool } = require("../../../utils/DB");
const { isAuthenticated } = require("../../../utils/middleware");

// 복원 요청 상세 조회 - GET /api/appr/restorations/:id
router.get("/:id", isAuthenticated, async (req, res) => {
  let conn;
  try {
    const restoration_id = req.params.id;
    const user_id = req.session.user.id;

    conn = await pool.getConnection();

    // 복원 요청 정보 조회
    const [rows] = await conn.query(
      `SELECT r.*, a.brand, a.model_name, a.category, a.images
      FROM restoration_requests r
      JOIN appraisals a ON r.appraisal_id = a.id
      WHERE r.id = ? AND r.user_id = ?`,
      [restoration_id, user_id],
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "해당 복원 요청 정보를 찾을 수 없습니다.",
      });
    }

    // JSON 데이터 파싱
    const restoration = rows[0];
    if (restoration.services) {
      restoration.services = JSON.parse(restoration.services);
    }
    if (restoration.delivery_info) {
      restoration.delivery_info = JSON.parse(restoration.delivery_info);
    }
    if (restoration.images) {
      restoration.images = JSON.parse(restoration.images);
    }
    if (restoration.appraisal) {
      if (restoration.appraisal.images) {
        restoration.appraisal.images = JSON.parse(restoration.appraisal.images);
      }
    }

    // 감정 정보 포맷팅
    const appraisal = {
      id: restoration.appraisal_id,
      brand: restoration.brand,
      model_name: restoration.model_name,
      category: restoration.category,
      images: restoration.images,
    };

    // 불필요한 필드 제거
    delete restoration.brand;
    delete restoration.model_name;
    delete restoration.category;
    delete restoration.images;

    // 응답 구성
    restoration.appraisal = appraisal;

    res.json({
      success: true,
      restoration,
    });
  } catch (err) {
    console.error("복원 요청 상세 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "복원 요청 상세 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

