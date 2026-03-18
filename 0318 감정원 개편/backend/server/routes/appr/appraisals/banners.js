const express = require("express");
const router = express.Router();

const { pool } = require("./shared");

// 활성 배너 목록 조회 - GET /api/appr/appraisals/banners (공개 조회)
router.get("/banners", async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();

    const [rows] = await conn.query(
      `SELECT 
        id, title, subtitle, description, banner_image,
        button_text, button_link, display_order
      FROM main_banners 
      WHERE is_active = true 
      ORDER BY display_order ASC, created_at DESC`
    );

    res.json({
      success: true,
      banners: rows,
    });
  } catch (err) {
    console.error("배너 목록 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "배너 목록 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
