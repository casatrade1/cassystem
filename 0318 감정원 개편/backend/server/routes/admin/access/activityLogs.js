const express = require("express");

const { pool, isAdmin, ensureAdminActivityTable } = require("./shared");

const router = express.Router();

router.get("/activity-logs", isAdmin, async (req, res) => {
  let conn;
  try {
    await ensureAdminActivityTable();
    conn = await pool.getConnection();

    const {
      actor = "",
      method = "",
      path = "",
      menu = "",
      action = "",
      dateFrom = "",
      dateTo = "",
      page = 1,
      limit = 50,
    } = req.query;

    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    const safePage = Math.max(parseInt(page, 10) || 1, 1);
    const offset = (safePage - 1) * safeLimit;

    const where = ["1=1"];
    const params = [];

    if (actor) {
      where.push("(actor_login_id LIKE ? OR actor_name LIKE ?)");
      params.push(`%${actor}%`, `%${actor}%`);
    }
    if (method) {
      where.push("action_method = ?");
      params.push(String(method).toUpperCase());
    }
    if (path) {
      where.push("action_path LIKE ?");
      params.push(`%${path}%`);
    }
    if (menu) {
      where.push("action_menu LIKE ?");
      params.push(`%${menu}%`);
    }
    if (action) {
      where.push(
        "(action_title LIKE ? OR action_summary LIKE ? OR action_label LIKE ?)",
      );
      params.push(`%${action}%`, `%${action}%`, `%${action}%`);
    }
    if (dateFrom) {
      where.push("DATE(created_at) >= DATE(?)");
      params.push(dateFrom);
    }
    if (dateTo) {
      where.push("DATE(created_at) <= DATE(?)");
      params.push(dateTo);
    }

    const whereSql = where.join(" AND ");
    const [rows] = await conn.query(
      `
      SELECT
        id, actor_user_id, actor_login_id, actor_name, actor_role,
        action_method, action_path, action_menu, action_title, action_summary, action_label, target_type, target_id,
        ip_address, user_agent, http_status, detail_json, created_at
      FROM admin_activity_logs
      WHERE ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?
      `,
      [...params, safeLimit, offset],
    );
    const [countRows] = await conn.query(
      `SELECT COUNT(*) AS total FROM admin_activity_logs WHERE ${whereSql}`,
      params,
    );

    res.json({
      logs: rows || [],
      pagination: {
        page: safePage,
        limit: safeLimit,
        total: Number(countRows?.[0]?.total || 0),
      },
    });
  } catch (error) {
    console.error("관리자 활동로그 조회 오류:", error);
    res.status(500).json({ message: "활동로그 조회 중 오류가 발생했습니다." });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

