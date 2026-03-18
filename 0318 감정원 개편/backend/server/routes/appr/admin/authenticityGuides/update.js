const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
  authenticityUpload,
} = require("../shared");

// 정품 구별법 수정 - PUT /api/appr/admin/authenticity-guides/:id
router.put(
  "/authenticity-guides/:id",
  isAuthenticated,
  isAdmin,
  authenticityUpload.fields([
    { name: "authentic_image", maxCount: 1 },
    { name: "fake_image", maxCount: 1 },
  ]),
  async (req, res) => {
    let conn;
    try {
      const guide_id = req.params.id;
      const { brand, guide_type, title, description, is_active } = req.body;

      conn = await pool.getConnection();

      // 구별법 존재 여부 확인
      const [guideRows] = await conn.query(
        "SELECT * FROM authenticity_guides WHERE id = ?",
        [guide_id],
      );

      if (guideRows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 정품 구별법을 찾을 수 없습니다.",
        });
      }

      const guide = guideRows[0];

      // 이미지 처리
      let authentic_image = guide.authentic_image;
      let fake_image = guide.fake_image;

      if (req.files) {
        if (req.files.authentic_image && req.files.authentic_image.length > 0) {
          authentic_image = `/images/authenticity/${req.files.authentic_image[0].filename}`;
        }

        if (req.files.fake_image && req.files.fake_image.length > 0) {
          fake_image = `/images/authenticity/${req.files.fake_image[0].filename}`;
        }
      }

      // 업데이트할 필드 구성
      const updateData = {};
      const updateFields = [];
      const updateValues = [];

      if (brand) {
        updateFields.push("brand = ?");
        updateValues.push(brand);
        updateData.brand = brand;
      }

      if (guide_type) {
        updateFields.push("guide_type = ?");
        updateValues.push(guide_type);
        updateData.guide_type = guide_type;
      }

      if (title) {
        updateFields.push("title = ?");
        updateValues.push(title);
        updateData.title = title;
      }

      if (description) {
        updateFields.push("description = ?");
        updateValues.push(description);
        updateData.description = description;
      }

      if (authentic_image !== guide.authentic_image) {
        updateFields.push("authentic_image = ?");
        updateValues.push(authentic_image);
        updateData.authentic_image = authentic_image;
      }

      if (fake_image !== guide.fake_image) {
        updateFields.push("fake_image = ?");
        updateValues.push(fake_image);
        updateData.fake_image = fake_image;
      }

      if (is_active !== undefined) {
        updateFields.push("is_active = ?");
        updateValues.push(is_active === "true" || is_active === true);
        updateData.is_active = is_active === "true" || is_active === true;
      }

      if (updateFields.length === 0) {
        return res.status(400).json({
          success: false,
          message: "업데이트할 정보가 없습니다.",
        });
      }

      // 업데이트 쿼리 실행
      const query = `UPDATE authenticity_guides SET ${updateFields.join(
        ", ",
      )} WHERE id = ?`;
      updateValues.push(guide_id);

      await conn.query(query, updateValues);

      res.json({
        success: true,
        guide: {
          id: guide_id,
          ...guide,
          ...updateData,
        },
      });
    } catch (err) {
      console.error("정품 구별법 수정 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "정품 구별법 수정 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
