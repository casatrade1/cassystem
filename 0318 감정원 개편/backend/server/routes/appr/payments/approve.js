const express = require("express");
const router = express.Router();

const {
  pool,
  isAuthenticated,
  axios,
  NICEPAY_API_URL,
  generateBasicAuthHeader,
  handleQuickLinkSubscription,
  handleCertificateIssue,
  handleRestorationService,
} = require("./shared");

// 결제 승인 요청 - POST /api/appr/payments/approve
router.post("/approve", isAuthenticated, async (req, res) => {
  let conn;
  try {
    const { orderId, authToken, amount } = req.body;

    if (!orderId || !authToken) {
      return res.status(400).json({
        success: false,
        message: "주문 번호와 인증 토큰이 누락되었습니다.",
      });
    }

    conn = await pool.getConnection();

    // 결제 정보 조회
    const [paymentRows] = await conn.query(
      "SELECT * FROM payments WHERE order_id = ? AND user_id = ?",
      [orderId, req.session.user.id]
    );

    if (paymentRows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "해당 결제 정보를 찾을 수 없습니다.",
      });
    }

    const payment = paymentRows[0];

    if (payment.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: "이미 처리된 결제입니다.",
      });
    }

    // 나이스페이 결제 승인 API 호출
    try {
      const response = await axios.post(
        `${NICEPAY_API_URL}/${authToken}`,
        {
          amount: parseInt(payment.amount),
        },
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: generateBasicAuthHeader(),
          },
        }
      );

      // 나이스페이 응답 처리
      if (response.data.resultCode === "0000") {
        // 결제 성공 처리
        const payMethod = response.data.payMethod || "CARD";
        const approveNo = response.data.approveNo || "";
        const tid = response.data.tid || "";
        const cardInfo = response.data.card
          ? JSON.stringify(response.data.card)
          : null;

        // 결제 상태 업데이트
        await conn.query(
          `UPDATE payments SET 
            status = ?, 
            payment_method = ?, 
            payment_gateway_transaction_id = ?,
            raw_response_data = ?,
            paid_at = NOW() 
          WHERE id = ?`,
          [
            "completed",
            payMethod,
            tid,
            JSON.stringify(response.data),
            payment.id,
          ]
        );

        // 관련 리소스 처리
        if (payment.product_type === "quicklink_subscription") {
          // 퀵링크 구독 처리
          await handleQuickLinkSubscription(conn, req.session.user.id);
        } else if (payment.related_resource_id) {
          if (payment.product_type === "certificate_issue") {
            // 감정서 발급 처리
            await handleCertificateIssue(conn, payment.related_resource_id);
          } else if (payment.product_type === "restoration_service") {
            // 복원 서비스 처리
            await handleRestorationService(conn, payment.related_resource_id);
          }
        }

        res.json({
          success: true,
          message: "결제가 성공적으로 처리되었습니다.",
          payment: {
            id: payment.id,
            order_id: payment.order_id,
            status: "completed",
            amount: payment.amount,
            paid_at: new Date(),
            receipt_url: response.data.receiptUrl || null,
            card_info: response.data.card || null,
          },
        });
      } else {
        // 결제 실패 처리
        await conn.query(
          "UPDATE payments SET status = ?, raw_response_data = ? WHERE id = ?",
          ["failed", JSON.stringify(response.data), payment.id]
        );

        res.status(400).json({
          success: false,
          message: `결제 승인 실패: ${
            response.data.resultMsg || "알 수 없는 오류"
          }`,
          errorCode: response.data.resultCode,
        });
      }
    } catch (error) {
      console.error("나이스페이 API 호출 중 오류:", error);

      // API 호출 실패 처리
      await conn.query(
        "UPDATE payments SET status = ?, raw_response_data = ? WHERE id = ?",
        [
          "approval_api_failed",
          JSON.stringify(error.response?.data || error.message),
          payment.id,
        ]
      );

      res.status(500).json({
        success: false,
        message: "결제 승인 API 호출 중 오류가 발생했습니다.",
      });
    }
  } catch (err) {
    console.error("결제 승인 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "결제 승인 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
