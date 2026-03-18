const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
  path,
  fs,
  uuidv4,
  generateCertificateNumber,
  generateQRCode,
  processUploadedImages,
  ensureWatermarkOnExistingImages,
  isWatermarked,
  structureImageData,
  ensureCertificatePDF,
  createZipStream,
  DEFAULT_PDF_COORDINATES,
  appraisalUpload,
  restorationUpload,
  authenticityUpload,
  bannerUpload,
  normalizeImageData,
} = require("../shared");

// 전체 복원 요청 목록 조회 - GET /api/appr/admin/restorations
router.get("/restorations", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    const { page = 1, limit = 20, status, search } = req.query;

    const offset = (parseInt(page) - 1) * parseInt(limit);

    conn = await pool.getConnection();

    let query = `
      SELECT 
        r.id, r.appraisal_id, r.status, r.total_price, 
        r.created_at, r.estimated_completion_date, r.completed_at,
        a.brand, a.model_name,
        u.id as user_id, u.email as user_email, u.company_name, u.login_id as user_login_id
      FROM restoration_requests r
      JOIN appraisals a ON r.appraisal_id = a.id
      JOIN users u ON r.user_id = u.id
      WHERE 1=1
    `;

    const queryParams = [];

    // 상태 필터 적용
    if (status) {
      query += " AND r.status = ?";
      queryParams.push(status);
    }

    // 검색 조건 추가
    if (search) {
      query +=
        " AND (a.brand LIKE ? OR a.model_name LIKE ? OR u.id LIKE ? OR u.email LIKE ? OR u.login_id LIKE ? OR u.company_name LIKE ?)";
      const searchPattern = `%${search}%`;
      queryParams.push(
        searchPattern,
        searchPattern,
        searchPattern,
        searchPattern,
        searchPattern,
        searchPattern,
      );
    }

    // 최신순 정렬 및 페이지네이션
    query += " ORDER BY r.created_at DESC LIMIT ? OFFSET ?";
    queryParams.push(parseInt(limit), offset);

    const [rows] = await conn.query(query, queryParams);

    // 전체 개수 조회
    let countQuery = `
      SELECT COUNT(*) as total 
      FROM restoration_requests r
      JOIN appraisals a ON r.appraisal_id = a.id
      JOIN users u ON r.user_id = u.id
      WHERE 1=1
    `;

    const countParams = [];

    if (status) {
      countQuery += " AND r.status = ?";
      countParams.push(status);
    }

    if (search) {
      countQuery +=
        " AND (a.brand LIKE ? OR a.model_name LIKE ? OR u.id LIKE ? OR u.email LIKE ? OR u.login_id LIKE ? OR u.company_name LIKE ?)";
      const searchPattern = `%${search}%`;
      countParams.push(
        searchPattern,
        searchPattern,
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
      restorations: rows,
      pagination: {
        currentPage: parseInt(page),
        totalPages: Math.ceil(total / parseInt(limit)),
        totalItems: total,
        limit: parseInt(limit),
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
