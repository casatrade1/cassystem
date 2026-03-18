const express = require("express");

const { pool, isAuthenticated, isAdmin } = require("../shared");

const router = express.Router();

// 회원 목록 조회 - GET /api/appr/admin/users
router.get("/users", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    const { page = 1, limit = 20, search } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    conn = await pool.getConnection();

    const queryParams = [];
    let query = `
      SELECT u.id, u.email, u.company_name, u.phone, u.created_at,
        a.tier, a.quick_link_credits_remaining, a.quick_link_monthly_limit,
        a.quick_link_subscription_type, a.quick_link_subscription_expires_at
      FROM users u
      LEFT JOIN appr_users a ON u.id = a.user_id
      WHERE 1=1
    `;

    // 검색 조건 추가
    if (search) {
      query += " AND (u.id LIKE ? OR u.email LIKE ? OR u.company_name LIKE ?)";
      const searchPattern = `%${search}%`;
      queryParams.push(searchPattern, searchPattern, searchPattern);
    }

    // 정렬 및 페이지네이션
    query += " ORDER BY u.created_at DESC LIMIT ? OFFSET ?";
    queryParams.push(parseInt(limit), offset);

    const [rows] = await conn.query(query, queryParams);

    // 전체 개수 조회
    let countQuery = "SELECT COUNT(*) as total FROM users u WHERE 1=1";
    const countParams = [];

    if (search) {
      countQuery +=
        " AND (u.id LIKE ? OR u.email LIKE ? OR u.company_name LIKE ?)";
      const searchPattern = `%${search}%`;
      countParams.push(searchPattern, searchPattern, searchPattern);
    }

    const [countResult] = await conn.query(countQuery, countParams);
    const total = countResult[0].total;

    res.json({
      success: true,
      users: rows,
      pagination: {
        total,
        totalPages: Math.ceil(total / parseInt(limit)),
        currentPage: parseInt(page),
        limit: parseInt(limit),
      },
    });
  } catch (err) {
    console.error("회원 목록 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "회원 목록 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
