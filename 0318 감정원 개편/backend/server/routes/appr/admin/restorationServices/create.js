const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
  uuidv4,
  restorationUpload,
} = require("../shared");

// 복원 서비스 추가 - POST /api/appr/admin/restoration-services
router.post(
  "/restoration-services",
  isAuthenticated,
  isAdmin,
  restorationUpload.fields([
    { name: "before_image", maxCount: 1 },
    { name: "after_image", maxCount: 1 },
  ]),
  async (req, res) => {
    let conn;
    try {
      const { name, description, price, estimated_days } = req.body;

      // 필수 필드 검증
      if (!name || !description || !price || !estimated_days) {
        return res.status(400).json({
          success: false,
          message: "필수 입력 항목이 누락되었습니다.",
        });
      }

      let before_image = null;
      let after_image = null;

      // 이미지 처리
      if (req.files) {
        if (req.files.before_image && req.files.before_image.length > 0) {
          before_image = `/images/restorations/${req.files.before_image[0].filename}`;
        }

        if (req.files.after_image && req.files.after_image.length > 0) {
          after_image = `/images/restorations/${req.files.after_image[0].filename}`;
        }
      }

      conn = await pool.getConnection();

      // 서비스 ID 생성
      const service_id = uuidv4();

      // 서비스 정보 저장 - price와 estimated_days 모두 문자열로 저장
      await conn.query(
        `INSERT INTO restoration_services (
        id, name, description, price, estimated_days,
        before_image, after_image, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          service_id,
          name,
          description,
          price, // 문자열로 저장
          estimated_days, // 문자열로 저장 (변경됨)
          before_image,
          after_image,
          true,
        ],
      );

      res.status(201).json({
        success: true,
        service: {
          id: service_id,
          name,
          description,
          price: price,
          estimated_days: estimated_days, // 문자열로 반환
          before_image,
          after_image,
          is_active: true,
        },
      });
    } catch (err) {
      console.error("복원 서비스 추가 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "복원 서비스 추가 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
