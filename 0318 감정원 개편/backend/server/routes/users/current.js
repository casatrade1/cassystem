const express = require("express");
const router = express.Router();

const { pool, requireNormalUser } = require("./shared");

router.get("/current", requireNormalUser, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const userId = req.session.user.id; // 세션에서 사용자 ID 가져오기

    // 사용자 정보 조회 - normal 사용자만
    const [users] = await conn.query(
      `SELECT id, login_id, registration_date, email, business_number, company_name, 
       phone, address, is_active, created_at, commission_rate 
       FROM users WHERE id = ? AND role = 'normal'`,
      [userId],
    );

    if (users.length === 0) {
      return res.status(404).json({ message: "회원을 찾을 수 없습니다." });
    }

    res.json(users[0]);
  } catch (error) {
    console.error("현재 사용자 정보 조회 오류:", error);
    res
      .status(500)
      .json({ message: "사용자 정보를 불러오는 중 오류가 발생했습니다." });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

