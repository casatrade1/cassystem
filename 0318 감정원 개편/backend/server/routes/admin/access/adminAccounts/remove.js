const express = require("express");

const { pool, isAdmin, requireSuperAdmin } = require("../shared");

const router = express.Router();

router.delete(
  "/admin-accounts/:userId",
  isAdmin,
  requireSuperAdmin,
  async (req, res) => {
    let conn;
    try {
      const userId = Number(req.params.userId);
      if (!userId)
        return res.status(400).json({ message: "유효하지 않은 사용자입니다." });

      conn = await pool.getConnection();
      const [users] = await conn.query(
        "SELECT login_id FROM users WHERE id = ? LIMIT 1",
        [userId],
      );
      if (!users.length)
        return res.status(404).json({ message: "사용자를 찾을 수 없습니다." });
      if (String(users[0].login_id).toLowerCase() === "admin") {
        return res
          .status(400)
          .json({ message: "superadmin 계정은 삭제할 수 없습니다." });
      }

      await conn.beginTransaction();
      await conn.query(
        "DELETE FROM admin_panel_permissions WHERE user_id = ?",
        [userId],
      );
      await conn.query("DELETE FROM users WHERE id = ?", [userId]);
      await conn.commit();

      return res.json({ success: true, message: "관리자 계정 삭제 완료" });
    } catch (error) {
      if (conn) await conn.rollback();
      console.error("관리자 계정 삭제 오류:", error);
      return res.status(500).json({ message: "관리자 계정 삭제 실패" });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;

