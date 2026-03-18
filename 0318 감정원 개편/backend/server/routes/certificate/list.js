const express = require("express");
const router = express.Router();

const { pool, isAuthenticated } = require("./shared");

// 3.2.2 사용자의 감정서 목록 조회
router.get("/", isAuthenticated, async (req, res) => {
  const user_id = req.session.user.id;
  const { status: queryStatus, page = 1, limit = 10 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  let conn;
  try {
    conn = await pool.getConnection();
    let sql = `
      SELECT 
        c.id, c.certificate_number, c.type, c.status, c.issued_date, c.created_at,
        a.brand, a.model_name, a.result as appraisal_result, JSON_UNQUOTE(JSON_EXTRACT(a.images, '$[0]')) as representative_image
      FROM certificates c
      JOIN appraisals a ON c.appraisal_id = a.id
      WHERE c.user_id = ?
    `;
    const params = [user_id];

    if (queryStatus) {
      sql += " AND c.status = ?";
      params.push(queryStatus);
    }
    sql += " ORDER BY c.created_at DESC LIMIT ? OFFSET ?";
    params.push(parseInt(limit), offset);

    const [certsFromDb] = await conn.query(sql, params);

    const certificates = certsFromDb.map((cert) => ({
      id: cert.id,
      certificate_number: cert.certificate_number,
      type: cert.type,
      status: cert.status,
      issued_date: cert.issued_date,
      appraisal: {
        brand: cert.brand,
        model_name: cert.model_name,
        result: cert.appraisal_result,
        representative_image: cert.representative_image,
      },
      created_at: cert.created_at,
    }));

    let countSql =
      "SELECT COUNT(*) as totalItems FROM certificates WHERE user_id = ?";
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
      certificates,
      pagination: {
        currentPage: parseInt(page),
        totalPages,
        totalItems,
        limit: parseInt(limit),
      },
    });
  } catch (error) {
    console.error("사용자 감정서 목록 조회 중 오류:", error);
    res.status(500).json({
      success: false,
      message: "감정서 목록 조회 중 오류가 발생했습니다.",
      code: "SERVER_ERROR",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

