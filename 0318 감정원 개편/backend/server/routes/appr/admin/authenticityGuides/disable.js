const express = require("express");

const router = express.Router();

const { pool, isAuthenticated, isAdmin } = require("../shared");

// 정품 구별법 비활성화 - DELETE /api/appr/admin/authenticity-guides/:id
router.delete(
  "/authenticity-guides/:id",
  isAuthenticated,
  isAdmin,
  async (req, res) => {
    let conn;
    try {
      const guide_id = req.params.id;

      conn = await pool.getConnection();

      // 실제 삭제 대신 비활성화 처리
      await conn.query(
        "UPDATE authenticity_guides SET is_active = false WHERE id = ?",
        [guide_id],
      );

      res.json({
        success: true,
        message: "정품 구별법이 비활성화되었습니다.",
      });
    } catch (err) {
      console.error("정품 구별법 삭제 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "정품 구별법 삭제 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
