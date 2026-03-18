const express = require("express");
const router = express.Router();
const QRCode = require("qrcode");

// 3.2.6 감정서 QR코드 이미지 제공
router.get("/:certificateNumber/qrcode", async (req, res) => {
  const { certificateNumber } = req.params;
  try {
    const frontendUrl = process.env.FRONTEND_URL || "https://casastrade.com";
    const verificationUrl = `${frontendUrl}/appr/result-detail/${certificateNumber}`;

    const qrCodeBuffer = await QRCode.toBuffer(verificationUrl, {
      errorCorrectionLevel: "H",
      margin: 2,
      width: 200,
      color: {
        dark: "#000000FF",
        light: "#FFFFFFFF",
      },
    });

    res.setHeader("Content-Type", "image/png");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="qrcode_${certificateNumber}.png"`,
    );
    res.send(qrCodeBuffer);
  } catch (error) {
    console.error("QR 코드 생성 중 오류:", error);
    res.status(500).json({
      success: false,
      message: "QR 코드 생성 중 오류가 발생했습니다.",
      code: "SERVER_ERROR",
    });
  }
});

module.exports = router;

