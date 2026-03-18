const express = require("express");

const router = express.Router();
const { pool } = require("../../../utils/DB");
const { isAuthenticated } = require("../../../utils/middleware");

// 복원 요청 목록 조회 - GET /api/appr/restorations
router.get("/", isAuthenticated, async (req, res) => {
  let conn;
  try {
    const user_id = req.session.user.id;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    const status = req.query.status;

    conn = await pool.getConnection();

    // 기본 쿼리
    let query = `
      SELECT r.id, r.appraisal_id, r.status, r.total_price, 
        r.created_at, r.estimated_completion_date, r.completed_at,
        a.brand, a.model_name
      FROM restoration_requests r
      JOIN appraisals a ON r.appraisal_id = a.id
      WHERE r.user_id = ?
    `;

    const queryParams = [user_id];

    // 상태 필터 적용
    if (status) {
      query += " AND r.status = ?";
      queryParams.push(status);
    }

    // 최신순 정렬 및 페이지네이션
    query += " ORDER BY r.created_at DESC LIMIT ? OFFSET ?";
    queryParams.push(limit, offset);

    // 쿼리 실행
    const [rows] = await conn.query(query, queryParams);

    // 전체 개수 조회
    let countQuery =
      "SELECT COUNT(*) as total FROM restoration_requests WHERE user_id = ?";
    const countParams = [user_id];

    if (status) {
      countQuery += " AND status = ?";
      countParams.push(status);
    }

    const [countResult] = await conn.query(countQuery, countParams);
    const total = countResult[0].total;

    // 결과 반환
    res.json({
      success: true,
      restorations: rows,
      pagination: {
        currentPage: page,
        totalPages: Math.ceil(total / limit),
        totalItems: total,
        limit,
      },
    });
  } catch (err) {
    console.error("복원 요청 목록 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "복원 요청 목록 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

