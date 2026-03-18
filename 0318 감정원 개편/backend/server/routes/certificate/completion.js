const express = require("express");
const router = express.Router();

const { pool, isAuthenticated } = require("./shared");

// 3.2.4 감정서 발급 완료 처리
router.put(
  "/:certificateNumber/completion",
  isAuthenticated,
  async (req, res) => {
    const { certificateNumber } = req.params;
    const { delivery_info, payment_info, status_to_update } = req.body;
    const user_id = req.session.user.id;

    if (!payment_info) {
      return res.status(400).json({
        success: false,
        message: "결제 정보가 누락되었습니다.",
        code: "INVALID_INPUT",
      });
    }

    let conn;
    try {
      conn = await pool.getConnection();
      const [certs] = await conn.query(
        "SELECT id, type, status, user_id, delivery_info as existing_delivery_info FROM certificates WHERE certificate_number = ?",
        [certificateNumber],
      );

      if (certs.length === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 감정서를 찾을 수 없습니다.",
          code: "NOT_FOUND",
        });
      }
      const certificate = certs[0];

      if (
        certificate.user_id !== user_id &&
        req.session.user &&
        req.session.user.role !== "admin"
      ) {
        // 관리자 예외 추가
        return res.status(403).json({
          success: false,
          message: "접근 권한이 없습니다.",
          code: "FORBIDDEN",
        });
      }

      if (
        certificate.type === "physical" &&
        !delivery_info &&
        !certificate.existing_delivery_info
      ) {
        return res.status(400).json({
          success: false,
          message: "실물 감정서 발급 시 배송 정보는 필수입니다.",
          code: "INVALID_INPUT",
        });
      }

      let newStatus = status_to_update;
      if (
        !newStatus &&
        (certificate.status === "pending_payment" ||
          certificate.status === "pending_issuance")
      ) {
        newStatus = certificate.type === "physical" ? "shipped" : "issued"; // 결제 완료 후 기본 상태
      } else if (!newStatus) {
        newStatus = certificate.status; // 상태 변경 없으면 기존 상태 유지
      }

      const updateFields = {
        payment_info: JSON.stringify(payment_info),
        status: newStatus,
        updated_at: new Date(),
      };

      if (newStatus === "issued" || newStatus === "shipped") {
        if (!certificate.issued_date) {
          // issued_date가 아직 설정되지 않았을 때만 업데이트
          updateFields.issued_date = new Date();
        }
      }
      if (delivery_info) {
        updateFields.delivery_info = JSON.stringify(delivery_info);
      }

      const sql = "UPDATE certificates SET ? WHERE certificate_number = ?";
      await conn.query(sql, [updateFields, certificateNumber]);

      res.json({
        success: true,
        message: "감정서 발급 처리가 완료되었습니다.",
        certificate: {
          certificate_number: certificateNumber,
          status: newStatus,
          delivery_info_updated: !!delivery_info,
        },
      });
    } catch (error) {
      console.error("감정서 발급 완료 처리 중 오류:", error);
      res.status(500).json({
        success: false,
        message: "감정서 발급 완료 처리 중 오류가 발생했습니다.",
        code: "SERVER_ERROR",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;

