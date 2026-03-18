const express = require("express");

const { pool, path, fs } = require("../shared");

const router = express.Router();

// 감정서 QR코드 이미지 - GET /api/appr/appraisals/certificate/:certificateNumber/qrcode
router.get("/certificate/:certificateNumber/qrcode", async (req, res) => {
  let conn;
  try {
    const certificateNumber = req.params.certificateNumber;

    conn = await pool.getConnection();

    // status 조건 제거
    const [rows] = await conn.query(
      "SELECT qrcode_url FROM appraisals WHERE certificate_number = ?",
      [certificateNumber],
    );

    if (rows.length === 0 || !rows[0].qrcode_url) {
      return res.status(404).json({
        success: false,
        message: "QR코드 이미지를 찾을 수 없습니다.",
      });
    }

    const qrcodePath = path.join(
      process.cwd(),
      "public",
      rows[0].qrcode_url.replace(/^\//, ""),
    );

    // QR 코드 이미지 파일 존재 여부 확인
    if (!fs.existsSync(qrcodePath)) {
      return res.status(404).json({
        success: false,
        message: "QR코드 이미지 파일을 찾을 수 없습니다.",
      });
    }

    // 이미지 전송
    res.setHeader("Content-Type", "image/png");

    const fileStream = fs.createReadStream(qrcodePath);
    fileStream.pipe(res);
  } catch (err) {
    console.error("QR코드 이미지 제공 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "QR코드 이미지 제공 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
