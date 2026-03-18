const express = require("express");

const { pool, isAuthenticated } = require("../shared");

const router = express.Router();

// 3.3.3 사용자의 복원 요청 목록 조회
router.get("/requests", isAuthenticated, async (req, res) => {
  const user_id = req.session.user.id;
  const { status: queryStatus, page = 1, limit = 10 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  let conn;
  try {
    conn = await pool.getConnection();
    let sql = `
      SELECT 
        rr.id, rr.status, rr.total_price, rr.estimated_completion_date, rr.created_at, rr.items,
        a.brand, a.model_name, JSON_UNQUOTE(JSON_EXTRACT(a.images, '$[0]')) as representative_image
      FROM restoration_requests rr
      JOIN appraisals a ON rr.appraisal_id = a.id
      WHERE rr.user_id = ?
    `;
    const params = [user_id];

    if (queryStatus) {
      sql += " AND rr.status = ?";
      params.push(queryStatus);
    }
    sql += " ORDER BY rr.created_at DESC LIMIT ? OFFSET ?";
    params.push(parseInt(limit), offset);

    const [requestsFromDb] = await conn.query(sql, params);

    const requests = requestsFromDb.map((req) => ({
      id: req.id,
      status: req.status,
      total_price: req.total_price,
      estimated_completion_date: req.estimated_completion_date,
      appraisal: {
        brand: req.brand,
        model_name: req.model_name,
        representative_image: req.representative_image,
      },
      items: req.items ? JSON.parse(req.items) : [],
      created_at: req.created_at,
    }));

    let countSql =
      "SELECT COUNT(*) as totalItems FROM restoration_requests WHERE user_id = ?";
    const countParams = [user_id];
    if (queryStatus) {
      countSql += " AND status = ?";
      countParams.push(queryStatus);
    }
    const [totalResult] = await conn.query(countSql, countParams);
    const totalItems = totalResult[0].totalItems;
    const totalPages = Math.ceil(totalItems / parseInt(limit));

    res.json({
      success: true,
      requests,
      pagination: {
        currentPage: parseInt(page),
        totalPages,
        totalItems,
        limit: parseInt(limit),
      },
    });
  } catch (error) {
    console.error("사용자 복원 요청 목록 조회 중 오류:", error);
    res.status(500).json({
      success: false,
      message: "복원 요청 목록 조회 중 오류가 발생했습니다.",
      code: "SERVER_ERROR",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
