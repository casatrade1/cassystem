const express = require("express");

const {
  pool,
  isAdmin,
  requireSuperAdmin,
  ensureAdminPermissionTable,
} = require("../shared");
const {
  ensureAllowDirectFinalLiveBidColumn,
} = require("../../../../utils/userBidPermissions");

const router = express.Router();

router.put(
  "/admin-accounts/:userId/final-live-bid-permission",
  isAdmin,
  requireSuperAdmin,
  async (req, res) => {
    let conn;
    try {
      await ensureAdminPermissionTable(pool);
      await ensureAllowDirectFinalLiveBidColumn(pool);

      const userId = Number(req.params.userId);
      if (!userId) {
        return res.status(400).json({ message: "유효하지 않은 사용자입니다." });
      }

      const allowDirectFinalLiveBid =
        Number(req.body?.allowDirectFinalLiveBid || 0) === 1;

      conn = await pool.getConnection();
      const [users] = await conn.query(
        `
        SELECT
          u.id,
          u.login_id,
          ap.user_id AS has_admin_permission
        FROM users u
        LEFT JOIN admin_panel_permissions ap ON ap.user_id = u.id
        WHERE u.id = ?
        LIMIT 1
        `,
        [userId],
      );

      if (!users.length) {
        return res.status(404).json({ message: "사용자를 찾을 수 없습니다." });
      }

      const user = users[0];
      const isSuperAdmin =
        String(user.login_id || "").toLowerCase() === "admin";
      const isAdminAccount = isSuperAdmin || Number(user.has_admin_permission || 0) > 0;

      if (!isAdminAccount) {
        return res.status(400).json({
          message: "관리자 계정에만 설정할 수 있습니다.",
        });
      }

      if (isSuperAdmin) {
        return res.status(400).json({
          message: "superadmin 계정은 항상 허용되어 변경할 수 없습니다.",
        });
      }

      await conn.query(
        `INSERT INTO admin_panel_permissions (user_id, is_superadmin, allowed_menus, allow_direct_final_live_bid)
         VALUES (?, 0, '[]', ?)
         ON DUPLICATE KEY UPDATE
           allow_direct_final_live_bid = VALUES(allow_direct_final_live_bid),
           updated_at = CURRENT_TIMESTAMP`,
        [userId, allowDirectFinalLiveBid ? 1 : 0],
      );

      return res.json({
        success: true,
        allowDirectFinalLiveBid,
      });
    } catch (error) {
      console.error("현장경매 최종입찰 직행 권한 저장 오류:", error);
      return res.status(500).json({ message: "권한 저장 실패" });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
