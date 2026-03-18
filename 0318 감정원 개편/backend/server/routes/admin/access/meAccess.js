const express = require("express");

const {
  pool,
  isAdmin,
  ADMIN_MENU_KEYS,
  isSuperAdminUser,
  parseAllowedMenus,
  ensureAdminPermissionTable,
} = require("./shared");

const router = express.Router();

router.get("/me/access", isAdmin, async (req, res) => {
  try {
    await ensureAdminPermissionTable(pool);
    const user = req.session?.user || {};
    const isSuper = isSuperAdminUser(user);
    const allowedMenus = isSuper
      ? ADMIN_MENU_KEYS
      : parseAllowedMenus(user.allowed_menus);
    return res.json({
      isAdmin: true,
      isSuperAdmin: isSuper,
      allowedMenus,
      menuKeys: ADMIN_MENU_KEYS,
    });
  } catch (error) {
    console.error("접근 권한 조회 오류:", error);
    return res.status(500).json({ message: "접근 권한 조회 실패" });
  }
});

module.exports = router;

