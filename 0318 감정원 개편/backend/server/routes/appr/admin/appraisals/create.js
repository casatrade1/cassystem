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

// 관리자 감정 생성 - POST /api/appr/admin/appraisals
router.post(
  "/appraisals",
  isAuthenticated,
  isAdmin,
  appraisalUpload.array("images", 20),
  async (req, res) => {
    let conn;
    try {
      const {
        user_id,
        appraisal_type,
        brand,
        model_name,
        category,
        remarks,
        product_link,
        platform,
        purchase_year,
        components_included,
        delivery_info,
        certificate_number,
      } = req.body;

      if (!user_id || !appraisal_type || !brand || !model_name || !category) {
        return res.status(400).json({
          success: false,
          message: "필수 입력 항목이 누락되었습니다.",
        });
      }

      conn = await pool.getConnection();

      const [userRows] = await conn.query("SELECT id FROM users WHERE id = ?", [
        user_id,
      ]);

      if (userRows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 사용자를 찾을 수 없습니다.",
        });
      }

      // ✅ 새 구조로 이미지 처리 - utils/appr.js와 동일한 방식 사용
      let finalImages = [];
      if (req.files && req.files.length > 0) {
        const imageUrls = await processUploadedImages(
          req.files,
          path.join(process.cwd(), "public", "images", "appraisals"),
          { skipExisting: true },
        );

        // ✅ 통일된 방식으로 구조화
        finalImages = structureImageData(imageUrls);
      }

      const finalCertificateNumber = await generateCertificateNumber(
        conn,
        certificate_number,
      );

      await conn.query(
        `INSERT INTO appraisals (
        user_id, appraisal_type, brand, model_name, category, 
        remarks, product_link, platform, purchase_year, 
        components_included, delivery_info, status, result,
        certificate_number, images
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          user_id,
          appraisal_type,
          brand,
          model_name,
          category,
          remarks || null,
          product_link || null,
          platform || null,
          purchase_year || null,
          components_included ? JSON.stringify(components_included) : null,
          delivery_info ? JSON.stringify(delivery_info) : null,
          "pending",
          "pending",
          finalCertificateNumber,
          // ✅ 통일된 방식으로 저장 (utils/appr.js와 동일)
          finalImages.length > 0 ? JSON.stringify(finalImages) : null,
        ],
      );

      const [createdAppraisal] = await conn.query(
        `SELECT a.*, u.email as user_email, u.company_name
       FROM appraisals a
       JOIN users u ON a.user_id = u.id
       WHERE a.certificate_number = ?`,
        [finalCertificateNumber],
      );

      res.status(201).json({
        success: true,
        appraisal: createdAppraisal[0],
      });
    } catch (err) {
      console.error("관리자 감정 생성 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: err.message || "감정 생성 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
