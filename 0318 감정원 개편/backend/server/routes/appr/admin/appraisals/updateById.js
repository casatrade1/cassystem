const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
  path,
  fs,
  generateQRCode,
  processUploadedImages,
  ensureWatermarkOnExistingImages,
  isWatermarked,
  structureImageData,
  appraisalUpload,
  normalizeImageData,
} = require("../shared");

const {
  updateAppraisalById,
  HttpError,
} = require("../../../../services/appr/admin/updateAppraisalById");

// 감정 결과 및 상태 업데이트 - PUT /api/appr/admin/appraisals/:id
router.put(
  "/appraisals/:id",
  isAuthenticated,
  isAdmin,
  appraisalUpload.fields([
    { name: "images", maxCount: 20 },
    { name: "pdf", maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const result = await updateAppraisalById({
        appraisalId: req.params.id,
        body: req.body,
        files: req.files,
        deps: {
          pool,
          path,
          fs,
          generateQRCode,
          processUploadedImages,
          ensureWatermarkOnExistingImages,
          isWatermarked,
          structureImageData,
          normalizeImageData,
        },
      });

      res.json(result);
    } catch (err) {
      if (err instanceof HttpError) {
        return res.status(err.status).json(err.body);
      }

      console.error("감정 정보 업데이트 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: err.message || "감정 정보 업데이트 중 서버 오류가 발생했습니다.",
      });
    }
  },
);

module.exports = router;

