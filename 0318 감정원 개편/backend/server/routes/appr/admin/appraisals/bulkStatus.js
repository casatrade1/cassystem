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

// 감정 상태 일괄 변경 - PUT /api/appr/admin/appraisals/bulk-status
router.put(
  "/appraisals/bulk-status",
  isAuthenticated,
  isAdmin,
  async (req, res) => {
    let conn;
    try {
      const { ids, status } = req.body;

      // 입력 검증
      if (!ids || !Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({
          success: false,
          message: "변경할 감정 ID 목록이 필요합니다.",
        });
      }

      if (!status) {
        return res.status(400).json({
          success: false,
          message: "변경할 상태가 필요합니다.",
        });
      }

      // 유효한 상태값 검증
      const validStatuses = ["pending", "in_review", "completed", "cancelled"];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "유효하지 않은 상태값입니다.",
        });
      }

      // ID 개수 제한 (안전을 위해)
      if (ids.length > 100) {
        return res.status(400).json({
          success: false,
          message: "한 번에 최대 100개까지만 변경할 수 있습니다.",
        });
      }

      conn = await pool.getConnection();

      // 감정 정보들 조회 (존재 여부 확인)
      const placeholders = ids.map(() => "?").join(", ");
      const [appraisalRows] = await conn.query(
        `SELECT id, certificate_number, brand, model_name, user_id, status FROM appraisals WHERE id IN (${placeholders})`,
        ids,
      );

      if (appraisalRows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "변경할 감정 정보를 찾을 수 없습니다.",
        });
      }

      // 실제로 존재하는 감정 ID들만 추출
      const foundIds = appraisalRows.map((appraisal) => appraisal.id);
      const notFoundIds = ids.filter((id) => !foundIds.includes(id));

      // 트랜잭션 시작
      await conn.beginTransaction();

      try {
        let updatedCount = 0;
        const updatedAppraisals = [];

        // 상태 일괄 업데이트
        const updateQuery = `UPDATE appraisals SET status = ? WHERE id IN (${placeholders})`;
        await conn.query(updateQuery, [status, ...foundIds]);

        updatedCount = foundIds.length;

        // 업데이트된 감정 정보 수집
        for (const appraisal of appraisalRows) {
          updatedAppraisals.push({
            id: appraisal.id,
            certificate_number: appraisal.certificate_number,
            brand: appraisal.brand,
            model_name: appraisal.model_name,
            user_id: appraisal.user_id,
            old_status: appraisal.status,
            new_status: status,
          });
        }

        // 트랜잭션 커밋
        await conn.commit();

        // 응답 구성
        const responseMessage =
          ids.length === 1
            ? "감정 상태가 성공적으로 변경되었습니다."
            : `${updatedCount}개의 감정 상태가 성공적으로 변경되었습니다.`;

        const response = {
          success: true,
          message: responseMessage,
          summary: {
            requested_count: ids.length,
            updated_count: updatedCount,
            new_status: status,
          },
          updated_appraisals: updatedAppraisals,
        };

        // 찾지 못한 ID가 있는 경우 추가 정보 제공
        if (notFoundIds.length > 0) {
          response.not_found_ids = notFoundIds;
          response.message += ` (${notFoundIds.length}개 ID를 찾을 수 없어 건너뛰었습니다.)`;
        }

        res.json(response);
      } catch (error) {
        // 트랜잭션 롤백
        await conn.rollback();
        throw error;
      }
    } catch (err) {
      console.error("감정 상태 일괄 변경 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message:
          err.message || "감정 상태 일괄 변경 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
