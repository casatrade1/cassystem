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

// 복원 상태 및 이미지 업데이트 - PUT /api/appr/admin/restorations/:id
router.put(
  "/restorations/:id",
  isAuthenticated,
  isAdmin,
  restorationUpload.fields([
    { name: "before_images", maxCount: 10 },
    { name: "after_images", maxCount: 10 },
    { name: "progress_images", maxCount: 10 },
  ]),
  async (req, res) => {
    let conn;
    try {
      const restoration_id = req.params.id;
      const {
        status,
        estimated_completion_date,
        completed_at,
        services: servicesJSON,
      } = req.body;

      conn = await pool.getConnection();

      // 복원 요청 정보 조회
      const [restorationRows] = await conn.query(
        "SELECT * FROM restoration_requests WHERE id = ?",
        [restoration_id],
      );

      if (restorationRows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 복원 요청 정보를 찾을 수 없습니다.",
        });
      }

      const restoration = restorationRows[0];
      let existingImages = restoration.images
        ? JSON.parse(restoration.images)
        : { before: [], after: [], progress: [] };
      let services = restoration.services
        ? JSON.parse(restoration.services)
        : [];

      // 이미지 처리
      if (req.files) {
        if (req.files.before_images) {
          const newBeforeImages = req.files.before_images.map(
            (file) => `/images/restorations/${file.filename}`,
          );
          existingImages.before = [
            ...(existingImages.before || []),
            ...newBeforeImages,
          ];
        }

        if (req.files.after_images) {
          const newAfterImages = req.files.after_images.map(
            (file) => `/images/restorations/${file.filename}`,
          );
          existingImages.after = [
            ...(existingImages.after || []),
            ...newAfterImages,
          ];
        }

        if (req.files.progress_images) {
          const newProgressImages = req.files.progress_images.map(
            (file) => `/images/restorations/${file.filename}`,
          );
          existingImages.progress = [
            ...(existingImages.progress || []),
            ...newProgressImages,
          ];
        }
      }

      // 서비스 상태 업데이트
      if (servicesJSON) {
        try {
          const updatedServices = JSON.parse(servicesJSON);

          // 서비스 ID를 기반으로 기존 서비스 업데이트
          services = services.map((service) => {
            const updatedService = updatedServices.find(
              (s) => s.service_id === service.service_id,
            );
            if (updatedService && updatedService.status) {
              return { ...service, status: updatedService.status };
            }
            return service;
          });
        } catch (error) {
          console.error("서비스 JSON 파싱 오류:", error);
        }
      }

      // 업데이트할 필드 구성
      const updateData = {};
      const updateFields = [];
      const updateValues = [];

      if (status) {
        updateFields.push("status = ?");
        updateValues.push(status);
        updateData.status = status;

        // 완료 상태로 변경 시 완료 시간 자동 설정
        if (status === "completed" && !completed_at) {
          updateFields.push("completed_at = NOW()");
          updateData.completed_at = new Date();
        }
      }

      if (estimated_completion_date) {
        updateFields.push("estimated_completion_date = ?");
        updateValues.push(estimated_completion_date);
        updateData.estimated_completion_date = estimated_completion_date;
      }

      if (completed_at) {
        updateFields.push("completed_at = ?");
        updateValues.push(completed_at);
        updateData.completed_at = completed_at;
      }

      if (services.length > 0) {
        updateFields.push("services = ?");
        updateValues.push(JSON.stringify(services));
        updateData.services = services;
      }

      updateFields.push("images = ?");
      updateValues.push(JSON.stringify(existingImages));
      updateData.images = existingImages;

      if (updateFields.length === 0) {
        return res.status(400).json({
          success: false,
          message: "업데이트할 정보가 없습니다.",
        });
      }

      // 업데이트 쿼리 실행
      const query = `UPDATE restoration_requests SET ${updateFields.join(
        ", ",
      )} WHERE id = ?`;
      updateValues.push(restoration_id);

      await conn.query(query, updateValues);

      res.json({
        success: true,
        restoration: {
          id: restoration_id,
          status: updateData.status || restoration.status,
          estimated_completion_date:
            updateData.estimated_completion_date ||
            restoration.estimated_completion_date,
          services: updateData.services || services,
          images: existingImages,
        },
      });
    } catch (err) {
      console.error("복원 상태 업데이트 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "복원 상태 업데이트 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
