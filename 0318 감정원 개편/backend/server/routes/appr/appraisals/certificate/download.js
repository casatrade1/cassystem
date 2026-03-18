const express = require("express");

const { pool, path, fs } = require("../shared");

const router = express.Router();

// PDF 감정서 다운로드 - GET /api/appr/appraisals/certificate/:certificateNumber/download
router.get("/certificate/:certificateNumber/download", async (req, res) => {
  let conn;
  try {
    const certificateNumber = req.params.certificateNumber;

    conn = await pool.getConnection();

    // status 조건 제거
    const [rows] = await conn.query(
      "SELECT certificate_url FROM appraisals WHERE certificate_number = ?",
      [certificateNumber],
    );

    if (rows.length === 0 || !rows[0].certificate_url) {
      return res.status(404).json({
        success: false,
        message: "감정서 PDF를 찾을 수 없습니다.",
      });
    }

    const pdfPath = path.join(
      process.cwd(),
      "public",
      rows[0].certificate_url.replace(/^\//, ""),
    );

    // PDF 파일 존재 여부 확인
    if (!fs.existsSync(pdfPath)) {
      return res.status(404).json({
        success: false,
        message: "감정서 PDF 파일을 찾을 수 없습니다.",
      });
    }

    // 파일 다운로드
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=\"certificate-${certificateNumber}.pdf\"`,
    );

    const fileStream = fs.createReadStream(pdfPath);
    fileStream.pipe(res);
  } catch (err) {
    console.error("감정서 다운로드 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "감정서 다운로드 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
