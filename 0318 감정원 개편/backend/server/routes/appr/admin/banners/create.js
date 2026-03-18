const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
  uuidv4,
  bannerUpload,
} = require("../shared");

// 배너 추가 - POST /api/appr/admin/banners
router.post(
  "/banners",
  isAuthenticated,
  isAdmin,
  bannerUpload.single("banner_image"),
  async (req, res) => {
    let conn;
    try {
      const {
        title,
        subtitle,
        description,
        button_text,
        button_link,
        display_order,
        is_active,
      } = req.body;

      let banner_image = null;
      if (req.file) {
        banner_image = `/images/banners/${req.file.filename}`;
      }

      conn = await pool.getConnection();

      const banner_id = uuidv4();

      await conn.query(
        `INSERT INTO main_banners (
          id, title, subtitle, description, banner_image,
          button_text, button_link, display_order, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          banner_id,
          title?.trim() || null,
          subtitle?.trim() || null,
          description.trim(),
          banner_image,
          button_text?.trim() || null,
          button_link?.trim() || null,
          parseInt(display_order) || 0,
          is_active === "true" || is_active === true,
        ],
      );

      res.status(201).json({
        success: true,
        banner: {
          id: banner_id,
          title: title?.trim() || null,
          subtitle: subtitle?.trim() || null,
          description: description.trim(),
          banner_image,
          button_text: button_text?.trim() || null,
          button_link: button_link?.trim() || null,
          display_order: parseInt(display_order) || 0,
          is_active: is_active === "true" || is_active === true,
        },
      });
    } catch (err) {
      console.error("배너 추가 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "배너 추가 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
