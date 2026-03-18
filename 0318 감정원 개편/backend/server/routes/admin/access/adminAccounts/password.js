const express = require("express");

const { pool, isAdmin, requireSuperAdmin } = require("../shared");

const router = express.Router();

router.put(
  "/admin-accounts/:userId/password",
  isAdmin,
  requireSuperAdmin,
  async (req, res) => {
    let conn;
    try {
      const userId = Number(req.params.userId);
      const password = String(req.body?.password || "").trim();
      if (!userId || !password)
        return res.status(400).json({ message: "요청값이 올바르지 않습니다." });

      conn = await pool.getConnection();
      const [users] = await conn.query(
        "SELECT login_id FROM users WHERE id = ? LIMIT 1",
        [userId],
      );
      if (!users.length)
        return res.status(404).json({ message: "사용자를 찾을 수 없습니다." });
      if (String(users[0].login_id).toLowerCase() === "admin") {
        return res.status(400).json({
          message: "superadmin 비밀번호는 여기서 변경할 수 없습니다.",
        });
      }

      const crypto = require("crypto");
      const hashedPassword = crypto
        .createHash("sha256")
        .update(password)
        .digest("hex");
      await conn.query(
        "UPDATE users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [hashedPassword, userId],
      );
      return res.json({ success: true, message: "비밀번호 변경 완료" });
    } catch (error) {
      console.error("관리자 비밀번호 변경 오류:", error);
      return res.status(500).json({ message: "비밀번호 변경 실패" });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;

