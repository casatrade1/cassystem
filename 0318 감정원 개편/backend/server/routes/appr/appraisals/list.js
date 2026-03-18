const express = require("express");
const router = express.Router();

const { pool, sanitizeDisplayModelName } = require("./shared");

// 감정 목록 조회 - GET /api/appr/appraisals (전체 목록 조회, 로그인 여부와 관계없이)
router.get("/", async (req, res) => {
  let conn;
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    const status = req.query.status;
    const all = req.query.all === "true";
    const today = req.query.today === "true";
    const myOnly = req.query.myOnly === "true"; // 새로운 파라미터 추가

    conn = await pool.getConnection();

    // 로그인 여부 확인
    const isAuthenticated =
      req.session && req.session.user && req.session.user.id;

    let query, queryParams, countQuery, countParams;

    if (isAuthenticated && myOnly) {
      // 로그인한 상태에서 myOnly=true인 경우: 본인의 감정 목록만 조회
      const user_id = req.session.user.id;

      query = `
        SELECT 
          id, appraisal_type, brand, model_name, status, result, certificate_number,
          created_at, JSON_EXTRACT(images, '$[0]') as representative_image
        FROM appraisals 
        WHERE user_id = ?
      `;
      queryParams = [user_id];

      countQuery = "SELECT COUNT(*) as total FROM appraisals WHERE user_id = ?";
      countParams = [user_id];
    } else {
      // 기본값: 모든 감정 목록 조회 (민감하지 않은 정보만)
      query = `
        SELECT 
          certificate_number, appraisal_type, brand, model_name, status, category,
          created_at
        FROM appraisals 
        WHERE 1=1
      `;
      queryParams = [];

      countQuery = "SELECT COUNT(*) as total FROM appraisals WHERE 1=1";
      countParams = [];
    }

    // 상태 필터 적용
    if (status) {
      query += " AND status = ?";
      queryParams.push(status);
      countQuery += " AND status = ?";
      countParams.push(status);
    }

    // today 필터 적용
    if (today) {
      query += " AND DATE(created_at) = CURDATE()";
      countQuery += " AND DATE(created_at) = CURDATE()";
    }

    // 최신순 정렬
    query += " ORDER BY created_at DESC";

    // limit이 0이 아닌 경우에만 페이지네이션 적용
    if (limit !== 0) {
      query += " LIMIT ? OFFSET ?";
      queryParams.push(limit, offset);
    }

    // 쿼리 실행
    const [rows] = await conn.query(query, queryParams);
    const [countResult] = await conn.query(countQuery, countParams);
    const total = countResult[0].total;

    // 결과 포맷팅
    let appraisals;
    if (isAuthenticated && myOnly) {
      // 본인 목록 조회인 경우: 모든 정보 포함
      appraisals = rows.map((row) => ({
        ...row,
        model_name: sanitizeDisplayModelName(row.brand, row.model_name),
        representative_image: row.representative_image
          ? JSON.parse(row.representative_image)
          : null,
      }));
    } else {
      // 전체 목록 조회인 경우: 민감하지 않은 정보만
      appraisals = rows.map((row) => ({
        certificate_number: row.certificate_number,
        appraisal_type: row.appraisal_type,
        brand: row.brand,
        model_name: sanitizeDisplayModelName(row.brand, row.model_name),
        status: row.status,
        category: row.category,
        created_at: row.created_at,
      }));
    }

    res.json({
      success: true,
      appraisals,
      pagination: {
        currentPage: page,
        totalPages: limit === 0 ? 1 : Math.ceil(total / limit),
        totalItems: total,
        limit,
      },
    });
  } catch (err) {
    console.error("감정 목록 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "감정 목록 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
