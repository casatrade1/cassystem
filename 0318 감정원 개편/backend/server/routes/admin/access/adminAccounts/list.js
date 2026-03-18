const express = require("express");
const {
  ensureAllowDirectFinalLiveBidColumn,
} = require("../../../../utils/userBidPermissions");

const {
  pool,
  isAdmin,
  requireSuperAdmin,
  ADMIN_MENU_KEYS,
  parseAllowedMenus,
  ensureAdminPermissionTable,
} = require("../shared");

const router = express.Router();

router.get("/admin-accounts", isAdmin, requireSuperAdmin, async (req, res) => {
  let conn;
  try {
    await ensureAdminPermissionTable(pool);
    await ensureAllowDirectFinalLiveBidColumn(pool);
    conn = await pool.getConnection();

    const [rows] = await conn.query(
      `
      SELECT
        u.id,
        u.login_id,
        u.company_name,
        u.is_active,
        u.created_at,
        ap.is_superadmin,
        ap.allowed_menus,
        ap.allow_direct_final_live_bid
      FROM users u
      LEFT JOIN admin_panel_permissions ap ON ap.user_id = u.id
      WHERE u.login_id = 'admin' OR ap.user_id IS NOT NULL
      ORDER BY (u.login_id = 'admin') DESC, u.login_id ASC
      `,
    );

    return res.json({
      accounts: (rows || []).map((r) => ({
        ...r,
        allowedMenus:
          Number(r.is_superadmin || 0) === 1
            ? ADMIN_MENU_KEYS
            : parseAllowedMenus(r.allowed_menus),
      })),
      menuKeys: ADMIN_MENU_KEYS,
    });
  } catch (error) {
    console.error("관리자 계정 목록 조회 오류:", error);
    return res.status(500).json({ message: "관리자 계정 목록 조회 실패" });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
