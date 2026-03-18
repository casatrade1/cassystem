const express = require("express");

const router = express.Router();

const { pool, isAuthenticated, isAdmin } = require("../shared");

// 결제 상세 정보 조회 - GET /api/appr/admin/payments/:id
router.get("/payments/:id", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    const payment_id = req.params.id;

    conn = await pool.getConnection();

    const [rows] = await conn.query(
      `SELECT p.*, u.email as user_email, u.company_name
      FROM payments p
      JOIN users u ON p.user_id = u.id
      WHERE p.id = ?`,
      [payment_id],
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "해당 결제 정보를 찾을 수 없습니다.",
      });
    }

    const payment = rows[0];

    // 관련 리소스 정보 조회 (연관된 리소스가 있는 경우)
    let relatedResource = null;

    if (payment.related_resource_id && payment.related_resource_type) {
      if (payment.related_resource_type === "appraisal") {
        const [appraisalRows] = await conn.query(
          "SELECT id, brand, model_name, appraisal_type, status, result FROM appraisals WHERE id = ?",
          [payment.related_resource_id],
        );

        if (appraisalRows.length > 0) {
          relatedResource = {
            type: "appraisal",
            data: appraisalRows[0],
          };
        }
      } else if (payment.related_resource_type === "restoration") {
        const [restorationRows] = await conn.query(
          `SELECT r.id, r.status, r.total_price, a.brand, a.model_name
          FROM restoration_requests r
          JOIN appraisals a ON r.appraisal_id = a.id
          WHERE r.id = ?`,
          [payment.related_resource_id],
        );

        if (restorationRows.length > 0) {
          relatedResource = {
            type: "restoration",
            data: restorationRows[0],
          };
        }
      }
    }

    // PG사 응답 데이터 파싱
    if (payment.raw_response_data) {
      try {
        payment.raw_response_data = JSON.parse(payment.raw_response_data);
      } catch (error) {
        console.error("PG사 응답 데이터 파싱 오류:", error);
      }
    }

    res.json({
      success: true,
      payment,
      related_resource: relatedResource,
    });
  } catch (err) {
    console.error("결제 상세 정보 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "결제 상세 정보 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
