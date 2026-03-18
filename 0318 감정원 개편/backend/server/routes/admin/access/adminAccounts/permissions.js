const express = require("express");

const {
  pool,
  isAdmin,
  requireSuperAdmin,
  sanitizeAllowedMenus,
  ensureAdminPermissionTable,
} = require("../shared");

const router = express.Router();

router.put(
  "/admin-accounts/:userId/permissions",
  isAdmin,
  requireSuperAdmin,
  async (req, res) => {
    let conn;
    try {
      await ensureAdminPermissionTable(pool);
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
          .json({ message: "superadmin 권한은 수정할 수 없습니다." });
      }

      const menus = sanitizeAllowedMenus(req.body?.allowedMenus || []);
      await conn.query(
        `INSERT INTO admin_panel_permissions (user_id, is_superadmin, allowed_menus)
       VALUES (?, 0, ?)
       ON DUPLICATE KEY UPDATE allowed_menus = VALUES(allowed_menus), is_superadmin = 0, updated_at = CURRENT_TIMESTAMP`,
        [userId, JSON.stringify(menus)],
      );
      return res.json({ success: true, message: "권한 저장 완료" });
    } catch (error) {
      console.error("관리자 권한 저장 오류:", error);
      return res.status(500).json({ message: "권한 저장 실패" });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;

