const express = require("express");
const router = express.Router();

const { pool, isAuthenticated } = require("./shared");

// 결제 내역 조회 - GET /api/appr/payments/history
router.get("/history", isAuthenticated, async (req, res) => {
  let conn;
  try {
    const user_id = req.session.user.id;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    const type = req.query.type;

    conn = await pool.getConnection();

    // 기본 쿼리
    let query = `
      SELECT 
        id, order_id, product_type, product_name, amount, 
        status, payment_method, paid_at, receipt_url
      FROM payments 
      WHERE user_id = ?
    `;

    const queryParams = [user_id];

    // 상품 유형 필터 적용
    if (type) {
      query += " AND product_type = ?";
      queryParams.push(type);
    }

    // 최신순 정렬 및 페이지네이션
    query += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
    queryParams.push(limit, offset);

    // 쿼리 실행
    const [rows] = await conn.query(query, queryParams);

    // 전체 개수 조회
    let countQuery = "SELECT COUNT(*) as total FROM payments WHERE user_id = ?";
    const countParams = [user_id];

    if (type) {
      countQuery += " AND product_type = ?";
      countParams.push(type);
    }

    const [countResult] = await conn.query(countQuery, countParams);
    const total = countResult[0].total;

    // 결과 반환
    res.json({
      success: true,
      payments: rows,
      pagination: {
        currentPage: page,
        totalPages: Math.ceil(total / limit),
        totalItems: total,
        limit,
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
