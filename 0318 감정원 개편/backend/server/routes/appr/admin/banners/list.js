const express = require("express");

const router = express.Router();

const { pool, isAuthenticated, isAdmin } = require("../shared");

// 배너 목록 조회 - GET /api/appr/admin/banners
router.get("/banners", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();

    const [rows] = await conn.query(
      "SELECT * FROM main_banners ORDER BY display_order ASC, created_at DESC",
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
