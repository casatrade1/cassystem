const express = require("express");

const router = express.Router();

const { pool, isAuthenticated, isAdmin } = require("../shared");

// 결제 내역 조회 - GET /api/appr/admin/payments
router.get("/payments", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    const {
      page = 1,
      limit = 20,
      status,
      type,
      startDate,
      endDate,
      search,
    } = req.query;

    const offset = (parseInt(page) - 1) * parseInt(limit);

    conn = await pool.getConnection();

    let query = `
      SELECT 
        p.id, p.user_id, p.order_id, p.product_type, p.product_name,
        p.amount, p.status, p.payment_method, p.paid_at, p.created_at,
        u.email as user_email, u.company_name
      FROM payments p
      JOIN users u ON p.user_id = u.id
      WHERE 1=1
    `;

    const queryParams = [];

    // 상태 필터 적용
    if (status) {
      query += " AND p.status = ?";
      queryParams.push(status);
    }

    // 상품 유형 필터 적용
    if (type) {
      query += " AND p.product_type = ?";
      queryParams.push(type);
    }

    // 날짜 범위 필터
    if (startDate) {
      query += " AND DATE(p.created_at) >= ?";
      queryParams.push(startDate);
    }

    if (endDate) {
      query += " AND DATE(p.created_at) <= ?";
      queryParams.push(endDate);
    }

    // 검색 조건 추가
    if (search) {
      query +=
        " AND (p.order_id LIKE ? OR p.product_name LIKE ? OR p.user_id LIKE ? OR u.email LIKE ?)";
      const searchPattern = `%${search}%`;
      queryParams.push(
        searchPattern,
        searchPattern,
        searchPattern,
        searchPattern,
      );
    }

    // 최신순 정렬 및 페이지네이션
    query += " ORDER BY p.created_at DESC LIMIT ? OFFSET ?";
    queryParams.push(parseInt(limit), offset);

    const [rows] = await conn.query(query, queryParams);

    // 전체 개수 조회
    let countQuery = `
      SELECT COUNT(*) as total 
      FROM payments p
      JOIN users u ON p.user_id = u.id
      WHERE 1=1
    `;

    const countParams = [];

    if (status) {
      countQuery += " AND p.status = ?";
      countParams.push(status);
    }

    if (type) {
      countQuery += " AND p.product_type = ?";
      countParams.push(type);
    }

    if (startDate) {
      countQuery += " AND DATE(p.created_at) >= ?";
      countParams.push(startDate);
    }

    if (endDate) {
      countQuery += " AND DATE(p.created_at) <= ?";
      countParams.push(endDate);
    }

    if (search) {
      countQuery +=
        " AND (p.order_id LIKE ? OR p.product_name LIKE ? OR p.user_id LIKE ? OR u.email LIKE ?)";
      const searchPattern = `%${search}%`;
      countParams.push(
        searchPattern,
        searchPattern,
        searchPattern,
        searchPattern,
      );
    }

    const [countResult] = await conn.query(countQuery, countParams);
    const total = countResult[0].total;

    res.json({
      success: true,
      payments: rows,
      pagination: {
        currentPage: parseInt(page),
        totalPages: Math.ceil(total / parseInt(limit)),
        totalItems: total,
        limit: parseInt(limit),
      },
    });
  } catch (err) {
    console.error("결제 내역 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "결제 내역 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
