const express = require("express");

const router = express.Router();

const { pool, isAuthenticated, isAdmin } = require("../shared");

// 복원 서비스 목록 조회 - GET /api/appr/admin/restoration-services
router.get(
  "/restoration-services",
  isAuthenticated,
  isAdmin,
  async (req, res) => {
    let conn;
    try {
      conn = await pool.getConnection();

      const [rows] = await conn.query(
        "SELECT * FROM restoration_services ORDER BY name ASC",
      );

      res.json({
        success: true,
        services: rows,
      });
    } catch (err) {
      console.error("복원 서비스 목록 조회 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "복원 서비스 목록 조회 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
