const express = require("express");
const router = express.Router();

const { pool } = require("./shared");

// 3.3.1 복원 서비스 목록 조회
router.get("/services", async (req, res) => {
  // 인증 불필요
  let conn;
  try {
    conn = await pool.getConnection();
    const [services] = await conn.query(
      "SELECT id, name, description, price, estimated_days, before_image, after_image, is_active FROM restoration_services WHERE is_active = TRUE ORDER BY price ASC",
    );
    res.json({ success: true, services });
  } catch (error) {
    console.error("복원 서비스 목록 조회 중 오류:", error);
    res.status(500).json({
      success: false,
      message: "복원 서비스 목록 조회 중 오류가 발생했습니다.",
      code: "SERVER_ERROR",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

