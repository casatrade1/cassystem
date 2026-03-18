const { pool } = require("../../../utils/DB");
const { isAdminUser, requireAdmin } = require("../../../utils/adminAuth");
const { ensureAdminActivityTable } = require("../../../utils/adminActivityLogger");
const {
  ADMIN_MENU_KEYS,
  isSuperAdminUser,
  parseAllowedMenus,
  sanitizeAllowedMenus,
  ensureAdminPermissionTable,
} = require("../../../utils/adminAccess");

const isAdmin = requireAdmin;

function requireSuperAdmin(req, res, next) {
  if (isSuperAdminUser(req.session?.user)) return next();
  return res.status(403).json({
    success: false,
    message: "슈퍼어드민 권한이 필요합니다.",
    code: "FORBIDDEN_SUPERADMIN",
  });
}

module.exports = {
  pool,
  isAdminUser,
  ensureAdminActivityTable,
  ADMIN_MENU_KEYS,
  isSuperAdminUser,
  parseAllowedMenus,
  sanitizeAllowedMenus,
  ensureAdminPermissionTable,
  isAdmin,
  requireSuperAdmin,
};

