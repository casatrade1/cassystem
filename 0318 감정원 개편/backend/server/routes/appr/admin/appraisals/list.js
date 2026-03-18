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

// 전체 감정 목록 조회 - GET /api/appr/admin/appraisals
router.get("/appraisals", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    const { page = 1, limit = 20, status, result, type, search } = req.query;

    const offset = (parseInt(page) - 1) * parseInt(limit);

    conn = await pool.getConnection();

    let query = `
      SELECT 
        a.id, a.user_id, a.appraisal_type, a.status, a.brand, a.model_name,
        a.category, a.result, a.certificate_number, a.created_at,
        u.email as user_email, u.company_name as company_name, u.login_id as user_login_id,
        a.images
      FROM appraisals a
      JOIN users u ON a.user_id = u.id
      WHERE 1=1
    `;

    const queryParams = [];

    // 필터 적용 (기존과 동일)
    if (status) {
      query += " AND a.status = ?";
      queryParams.push(status);
    }

    if (result) {
      query += " AND a.result = ?";
      queryParams.push(result);
    }

    if (type) {
      query += " AND a.appraisal_type = ?";
      queryParams.push(type);
    }

    if (search) {
      query +=
        " AND (a.brand LIKE ? OR a.model_name LIKE ? OR a.user_id LIKE ? OR a.certificate_number LIKE ? OR u.login_id LIKE ? OR u.company_name LIKE ?)";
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

    query += " ORDER BY a.created_at DESC LIMIT ? OFFSET ?";
    queryParams.push(parseInt(limit), offset);

    const [rows] = await conn.query(query, queryParams);

    // ✅ 대표 이미지 추출 시 호환성 처리
    const processedRows = rows.map((row) => {
      const normalizedImages = normalizeImageData(row.images);
      return {
        ...row,
        representative_image:
          normalizedImages.length > 0 ? normalizedImages[0] : null,
      };
    });

    // 전체 개수 조회 (기존과 동일)
    let countQuery =
      "SELECT COUNT(*) as total FROM appraisals a JOIN users u ON a.user_id = u.id WHERE 1=1";
    const countParams = [];

    if (status) {
      countQuery += " AND a.status = ?";
      countParams.push(status);
    }

    if (result) {
      countQuery += " AND a.result = ?";
      countParams.push(result);
    }

    if (type) {
      countQuery += " AND a.appraisal_type = ?";
      countParams.push(type);
    }

    if (search) {
      countQuery +=
        " AND (a.brand LIKE ? OR a.model_name LIKE ? OR a.user_id LIKE ? OR a.certificate_number LIKE ? OR u.login_id LIKE ? OR u.company_name LIKE ?)";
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
      appraisals: processedRows,
      pagination: {
        currentPage: parseInt(page),
        totalPages: Math.ceil(total / parseInt(limit)),
        totalItems: total,
        limit: parseInt(limit),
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
