const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
  uuidv4,
  authenticityUpload,
} = require("../shared");

// 정품 구별법 추가 - POST /api/appr/admin/authenticity-guides
router.post(
  "/authenticity-guides",
  isAuthenticated,
  isAdmin,
  authenticityUpload.fields([
    { name: "authentic_image", maxCount: 1 },
    { name: "fake_image", maxCount: 1 },
  ]),
  async (req, res) => {
    let conn;
    try {
      const { brand, guide_type, title, description } = req.body;

      // 필수 필드 검증
      if (!brand || !guide_type || !title || !description) {
        return res.status(400).json({
          success: false,
          message: "필수 입력 항목이 누락되었습니다.",
        });
      }

      // 이미지 처리
      let authentic_image = null;
      let fake_image = null;

      if (req.files) {
        if (req.files.authentic_image && req.files.authentic_image.length > 0) {
          authentic_image = `/images/authenticity/${req.files.authentic_image[0].filename}`;
        }

        if (req.files.fake_image && req.files.fake_image.length > 0) {
          fake_image = `/images/authenticity/${req.files.fake_image[0].filename}`;
        }
      }

      conn = await pool.getConnection();

      // 구별법 ID 생성
      const guide_id = uuidv4();

      // 정보 저장
      await conn.query(
        `INSERT INTO authenticity_guides (
          id, brand, guide_type, title, description,
          authentic_image, fake_image, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          guide_id,
          brand,
          guide_type,
          title,
          description,
          authentic_image,
          fake_image,
          true,
        ],
      );

      res.status(201).json({
        success: true,
        guide: {
          id: guide_id,
          brand,
          guide_type,
          title,
          description,
          authentic_image,
          fake_image,
          is_active: true,
        },
      });
    } catch (err) {
      console.error("정품 구별법 추가 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "정품 구별법 추가 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
