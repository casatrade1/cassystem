const express = require("express");

const { pool, ensureAdminPermissionTable, hashPassword } = require("./shared");
const { parseAllowedMenus } = require("../../utils/adminAccess");
const {
  ensureAllowDirectFinalLiveBidColumn,
} = require("../../utils/userBidPermissions");

const router = express.Router();

router.post("/login", async (req, res) => {
  let conn;
  try {
    const { id, password } = req.body;

    conn = await pool.getConnection();
    await ensureAdminPermissionTable(pool);
    await ensureAllowDirectFinalLiveBidColumn(pool);
    const hashedPassword = hashPassword(password);

    // login_id로 조회 - id(INT)와 login_id(VARCHAR) 모두 가져오기
    const [users] = await conn.query(
      `SELECT
        u.id, u.login_id, u.email, u.company_name, u.is_active, u.password, u.role,
        app.is_superadmin, app.allowed_menus, app.allow_direct_final_live_bid
      FROM users u
      LEFT JOIN admin_panel_permissions app ON app.user_id = u.id
      WHERE u.login_id = ?
      LIMIT 1`,
      [id],
    );

    if (users.length === 0) {
      return res.status(401).json({
        message:
          '접근 권한이 없습니다. 카카오톡으로 문의주세요.<br><a href="https://pf.kakao.com/_xcCxoqn/chat" target="_blank" class="kakao-link" style="display:block; color: rgb(0, 48, 135); hover: rgb(0, 48, 135); text-decoration: none; hover:text-decoration: underline; margin-top:10px"><i class="fas fa-comments"></i> 카카오톡 상담</a>',
      });
    } else if (users[0].password != hashedPassword) {
      return res.status(401).json({
        message: "비밀번호가 다릅니다.",
      });
    }

    const user = users[0];

    if (!user.is_active) {
      return res.status(403).json({
        message: "서비스 기간이 만기되었습니다. 카카오톡으로 문의주세요.",
      });
    }

    // 로그인 성공 - id(INT)와 login_id(VARCHAR) 모두 세션에 저장
    const isSuperAdmin =
      String(user.login_id || "").toLowerCase() === "admin" ||
      Number(user.is_superadmin || 0) === 1;
    // NOTE:
    // allowed_menus 가 "[]" 같은 문자열로 저장되어 있으면 Boolean("[]") === true 이므로
    // 일반 사용자도 관리자 패널로 오인될 수 있다.
    // 실제로 접근 가능한 메뉴가 1개 이상일 때만 관리자 패널 사용자로 간주한다.
    const isAdminPanel =
      isSuperAdmin || parseAllowedMenus(user.allowed_menus).length > 0;

    req.session.user = {
      id: user.id, // INT - DB JOIN용
      login_id: user.login_id, // VARCHAR - 화면 표시용
      email: user.email,
      company_name: user.company_name,
      role: user.role,
      is_superadmin: isSuperAdmin ? 1 : 0,
      is_admin_panel: isAdminPanel ? 1 : 0,
      allowed_menus: user.allowed_menus || null,
      allow_direct_final_live_bid:
        Number(user.allow_direct_final_live_bid || 0) === 1 ? 1 : 0,
    };

    res.json({ message: "로그인 성공", user: req.session.user });
  } catch (err) {
    console.error("로그인 중 오류 발생:", err);
    res.status(500).json({ message: "로그인 처리 중 오류가 발생했습니다." });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
