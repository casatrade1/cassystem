const express = require("express");

const router = express.Router();
const { pool } = require("../../../utils/DB");

// 복원 서비스 목록 조회 - GET /api/appr/restorations/services
router.get("/services", async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();

    const [rows] = await conn.query(
      "SELECT id, name, description, price, estimated_days, before_image, after_image, is_active FROM restoration_services WHERE is_active = true",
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
});

module.exports = router;

