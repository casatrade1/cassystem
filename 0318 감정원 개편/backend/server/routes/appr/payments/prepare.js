const express = require("express");
const router = express.Router();

const {
  pool,
  isAuthenticated,
  uuidv4,
  crypto,
  NICEPAY_CLIENT_KEY,
  NICEPAY_SECRET_KEY,
} = require("./shared");

// 결제 준비 - POST /api/appr/payments/prepare
router.post("/prepare", isAuthenticated, async (req, res) => {
  let conn;
  try {
    const { product_type, product_name, amount, related_resource_id } =
      req.body;

    // 필수 필드 검증
    if (!product_type || !product_name || !amount) {
      return res.status(400).json({
        success: false,
        message: "필수 입력 항목이 누락되었습니다.",
      });
    }

    const user_id = req.session.user.id;
    // 주문 ID 생성 (나이스페이 가이드에 맞게 포맷 변경)
    const order_id = `ORDER_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    conn = await pool.getConnection();

    // 결제 정보 저장
    const [insertResult] = await conn.query(
      `INSERT INTO payments (
        id, user_id, order_id, product_type, product_name, 
        amount, status, related_resource_id, related_resource_type
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        uuidv4(),
        user_id,
        order_id,
        product_type,
        product_name,
        amount,
        "pending",
        related_resource_id || null,
        related_resource_id
          ? product_type === "restoration_service"
            ? "restoration"
            : "appraisal"
          : null,
      ]
    );

    // 나이스페이 SDK 파라미터 생성
    const timestamp = Date.now().toString();
    const signature = crypto
      .createHmac("sha256", NICEPAY_SECRET_KEY)
      .update(order_id + amount + timestamp)
      .digest("hex");

    // 프론트엔드에서 사용할 반환 URL 설정
    const returnUrl = `${
      process.env.FRONTEND_URL || "http://localhost:3000"
    }/appr/payment-callback`;

    const paramsForNicePaySDK = {
      clientId: NICEPAY_CLIENT_KEY,
      method: "card", // 기본 결제 수단
      orderId: order_id,
      amount: parseInt(amount),
      goodsName: product_name,
      returnUrl: returnUrl,
      timestamp: timestamp,
      signature: signature,
      // 필요에 따라 추가 파라미터 설정
    };

    res.json({
      success: true,
      order_id,
      paramsForNicePaySDK,
    });
  } catch (err) {
    console.error("결제 준비 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "결제 준비 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
