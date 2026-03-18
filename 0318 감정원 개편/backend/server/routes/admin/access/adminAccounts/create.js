const express = require("express");

const {
  pool,
  isAdmin,
  requireSuperAdmin,
  sanitizeAllowedMenus,
  ensureAdminPermissionTable,
} = require("../shared");

const router = express.Router();

router.post("/admin-accounts", isAdmin, requireSuperAdmin, async (req, res) => {
  let conn;
  try {
    await ensureAdminPermissionTable(pool);
    const { loginId, password, name, allowedMenus = [] } = req.body || {};
    const safeLoginId = String(loginId || "").trim();
    const safePassword = String(password || "").trim();
    const safeName = String(name || "").trim();

    if (!safeLoginId || !safePassword) {
      return res.status(400).json({ message: "아이디/비밀번호는 필수입니다." });
    }
    if (!safeLoginId.startsWith("admin")) {
      return res
        .status(400)
        .json({ message: "관리자 아이디는 admin으로 시작해야 합니다." });
    }

    conn = await pool.getConnection();
    const crypto = require("crypto");
    const hashedPassword = crypto
      .createHash("sha256")
      .update(safePassword)
      .digest("hex");
    const menus = sanitizeAllowedMenus(allowedMenus);

    await conn.beginTransaction();

    const [exists] = await conn.query(
      "SELECT id FROM users WHERE login_id = ? LIMIT 1",
      [safeLoginId],
    );
    let userId;
    if (exists.length > 0) {
      userId = exists[0].id;
      await conn.query(
        "UPDATE users SET password = ?, company_name = ?, is_active = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [hashedPassword, safeName || safeLoginId, userId],
      );
    } else {
      const [ins] = await conn.query(
        `INSERT INTO users
         (login_id, registration_date, password, company_name, is_active, commission_rate, role)
         VALUES (?, CURDATE(), ?, ?, 1, 0, 'normal')`,
        [safeLoginId, hashedPassword, safeName || safeLoginId],
      );
      userId = ins.insertId;
    }

    await conn.query(
      `INSERT INTO admin_panel_permissions (user_id, is_superadmin, allowed_menus)
       VALUES (?, 0, ?)
       ON DUPLICATE KEY UPDATE is_superadmin = 0, allowed_menus = VALUES(allowed_menus), updated_at = CURRENT_TIMESTAMP`,
      [userId, JSON.stringify(menus)],
    );

    await conn.commit();
    return res.json({ success: true, message: "관리자 계정 생성 완료" });
  } catch (error) {
    if (conn) await conn.rollback();
    console.error("관리자 계정 생성 오류:", error);
    return res.status(500).json({ message: "관리자 계정 생성 실패" });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

