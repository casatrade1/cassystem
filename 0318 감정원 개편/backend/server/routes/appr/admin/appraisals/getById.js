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

// 감정 상세 정보 조회 - GET /api/appr/admin/appraisals/:id
router.get("/appraisals/:id", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    const appraisal_id = req.params.id;

    conn = await pool.getConnection();

    const [rows] = await conn.query(
      `SELECT a.*, u.email as user_email, u.company_name
      FROM appraisals a
      JOIN users u ON a.user_id = u.id
      WHERE a.id = ?`,
      [appraisal_id],
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "해당 감정 정보를 찾을 수 없습니다.",
      });
    }

    // JSON 데이터 파싱 및 호환성 처리
    const appraisal = rows[0];
    if (appraisal.components_included) {
      appraisal.components_included = JSON.parse(appraisal.components_included);
    }
    if (appraisal.delivery_info) {
      appraisal.delivery_info = JSON.parse(appraisal.delivery_info);
    }

    // 이미지 데이터 정규화
    if (appraisal.images) {
      appraisal.images = normalizeImageData(appraisal.images);
    } else {
      appraisal.images = [];
    }

    res.json({
      success: true,
      appraisal,
    });
  } catch (err) {
    console.error("감정 상세 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "감정 상세 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
