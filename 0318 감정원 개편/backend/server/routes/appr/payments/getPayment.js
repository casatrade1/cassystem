const express = require("express");
const router = express.Router();

const { pool, isAuthenticated } = require("./shared");

// 결제 정보 조회 - GET /api/appr/payments/:orderId
router.get("/:orderId", isAuthenticated, async (req, res) => {
  let conn;
  try {
    const orderId = req.params.orderId;

    conn = await pool.getConnection();

    const [rows] = await conn.query(
      "SELECT * FROM payments WHERE order_id = ? AND user_id = ?",
      [orderId, req.session.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "해당 결제 정보를 찾을 수 없습니다.",
      });
    }

    // raw_response_data가 있으면 JSON 파싱
    const payment = rows[0];
    if (payment.raw_response_data) {
      try {
        payment.raw_response_data = JSON.parse(payment.raw_response_data);
      } catch (error) {
        console.error("결제 응답 데이터 파싱 오류:", error);
      }
    }

    res.json({
      success: true,
      payment: payment,
    });
  } catch (err) {
    console.error("결제 정보 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "결제 정보 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
