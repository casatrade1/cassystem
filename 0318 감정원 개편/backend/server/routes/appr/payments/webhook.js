const express = require("express");
const router = express.Router();

const {
  pool,
  handleQuickLinkSubscription,
  handleCertificateIssue,
  handleRestorationService,
} = require("./shared");

// 결제 웹훅 처리 - POST /api/appr/payments/webhook
router.post("/webhook", async (req, res) => {
  let conn;
  try {
    // 나이스페이 웹훅 데이터
    const {
      resultCode,
      resultMsg,
      tid,
      orderId,
      ediDate,
      signature,
      status,
      paidAt,
      payMethod,
      amount,
      goodsName,
      receiptUrl,
      card,
    } = req.body;

    if (!orderId || !tid || !resultCode) {
      return res.status(400).send("Bad Request: Missing required parameters");
    }

    conn = await pool.getConnection();

    // 결제 정보 조회
    const [rows] = await conn.query(
      "SELECT * FROM payments WHERE order_id = ?",
      [orderId]
    );

    if (rows.length === 0) {
      return res.status(404).send("Not Found: Order not found");
    }

    const payment = rows[0];

    // 웹훅 서명 검증 (필요 시)
    // Note: 실제 구현 시 나이스페이 문서에 따라 signature 검증 로직 추가 필요

    // 금액 검증
    if (parseFloat(payment.amount) !== parseFloat(amount)) {
      await conn.query(
        "UPDATE payments SET status = ?, raw_response_data = ? WHERE id = ?",
        ["auth_signature_mismatch", JSON.stringify(req.body), payment.id]
      );
      return res.status(400).send("Amount Mismatch");
    }

    // 결제 상태 업데이트
    let newStatus;
    if (status === "paid" && resultCode === "0000") {
      newStatus = "completed";
    } else if (status === "ready" && resultCode === "0000") {
      newStatus = "ready"; // 가상계좌 발급 상태
    } else if (status === "vbankReady") {
      newStatus = "vbank_ready";
    } else if (status === "vbankExpired") {
      newStatus = "vbank_expired";
    } else if (status === "canceled") {
      newStatus = "cancelled";
    } else {
      newStatus = "failed";
    }

    // 웹훅 데이터 저장
    await conn.query(
      `UPDATE payments SET 
        status = ?, 
        payment_gateway_transaction_id = ?, 
        raw_response_data = ?,
        payment_method = ?,
        card_info = ?,
        receipt_url = ?,
        paid_at = ?
      WHERE id = ?`,
      [
        newStatus,
        tid,
        JSON.stringify(req.body),
        payMethod || payment.payment_method,
        card ? JSON.stringify(card) : null,
        receiptUrl || null,
        paidAt || null,
        payment.id,
      ]
    );

    // 관련 리소스 처리 (성공인 경우)
    if (newStatus === "completed") {
      if (payment.product_type === "quicklink_subscription") {
        await handleQuickLinkSubscription(conn, payment.user_id);
      } else if (payment.related_resource_id) {
        if (payment.product_type === "certificate_issue") {
          await handleCertificateIssue(conn, payment.related_resource_id);
        } else if (payment.product_type === "restoration_service") {
          await handleRestorationService(conn, payment.related_resource_id);
        }
      }
    }

    // 200 응답 (나이스페이 웹훅은 200 OK 응답을 기대)
    res.status(200).send("OK");
  } catch (err) {
    console.error("결제 웹훅 처리 중 오류 발생:", err);
    res.status(500).send("Internal Server Error");
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
