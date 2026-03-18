const express = require("express");

const { pool, requireSelfOrAdmin } = require("../shared");

const router = express.Router();

// 특정 회원 조회 - 본인 또는 관리자
router.get("/:id", requireSelfOrAdmin, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const id = req.params.id;

    // 회원 정보 조회 - normal 사용자만
    const [users] = await conn.query(
      `SELECT id, login_id, registration_date, email, business_number, company_name, 
       phone, address, is_active, created_at, commission_rate, document_type 
       FROM users WHERE id = ? AND role = 'normal'`,
      [id],
    );

    if (users.length === 0) {
      return res.status(404).json({ message: "회원을 찾을 수 없습니다." });
    }

    res.json(users[0]);
  } catch (error) {
    console.error("회원 조회 오류:", error);
    res
      .status(500)
      .json({ message: "회원 정보를 불러오는 중 오류가 발생했습니다." });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
