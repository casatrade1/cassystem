const express = require("express");

const router = express.Router();

const { pool, isAuthenticated, isAdmin, bannerUpload } = require("../shared");

// 배너 수정 - PUT /api/appr/admin/banners/:id
router.put(
  "/banners/:id",
  isAuthenticated,
  isAdmin,
  bannerUpload.single("banner_image"),
  async (req, res) => {
    let conn;
    try {
      const banner_id = req.params.id;
      const {
        title,
        subtitle,
        description,
        button_text,
        button_link,
        display_order,
        is_active,
      } = req.body;

      conn = await pool.getConnection();

      // 배너 존재 여부 확인
      const [bannerRows] = await conn.query(
        "SELECT * FROM main_banners WHERE id = ?",
        [banner_id],
      );

      if (bannerRows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 배너를 찾을 수 없습니다.",
        });
      }

      const banner = bannerRows[0];
      let banner_image = banner.banner_image;

      // 새 이미지가 업로드된 경우
      if (req.file) {
        banner_image = `/images/banners/${req.file.filename}`;
      }

      // 업데이트할 필드 구성
      const updateData = {};
      const updateFields = [];
      const updateValues = [];

      if (title !== undefined) {
        updateFields.push("title = ?");
        updateValues.push(title);
        updateData.title = title;
      }

      if (subtitle !== undefined) {
        updateFields.push("subtitle = ?");
        updateValues.push(subtitle);
        updateData.subtitle = subtitle;
      }

      if (description !== undefined) {
        updateFields.push("description = ?");
        updateValues.push(description);
        updateData.description = description;
      }

      if (banner_image !== banner.banner_image) {
        updateFields.push("banner_image = ?");
        updateValues.push(banner_image);
        updateData.banner_image = banner_image;
      }

      if (button_text !== undefined) {
        updateFields.push("button_text = ?");
        updateValues.push(button_text);
        updateData.button_text = button_text;
      }

      if (button_link !== undefined) {
        updateFields.push("button_link = ?");
        updateValues.push(button_link);
        updateData.button_link = button_link;
      }

      if (display_order !== undefined) {
        updateFields.push("display_order = ?");
        updateValues.push(parseInt(display_order));
        updateData.display_order = parseInt(display_order);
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
      const query = `UPDATE main_banners SET ${updateFields.join(
        ", ",
      )} WHERE id = ?`;
      updateValues.push(banner_id);

      await conn.query(query, updateValues);

      res.json({
        success: true,
        banner: {
          id: banner_id,
          ...banner,
          ...updateData,
        },
      });
    } catch (err) {
      console.error("배너 수정 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "배너 수정 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
