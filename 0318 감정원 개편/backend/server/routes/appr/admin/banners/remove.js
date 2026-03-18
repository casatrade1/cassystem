const express = require("express");

const router = express.Router();

const { pool, isAuthenticated, isAdmin } = require("../shared");

// 배너 삭제 - DELETE /api/appr/admin/banners/:id
router.delete("/banners/:id", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    const banner_id = req.params.id;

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

    // 배너 삭제
    await conn.query("DELETE FROM main_banners WHERE id = ?", [banner_id]);

    res.json({
      success: true,
      message: "배너가 삭제되었습니다.",
    });
  } catch (err) {
    console.error("배너 삭제 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "배너 삭제 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
