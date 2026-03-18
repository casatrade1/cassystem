const express = require("express");
const router = express.Router();
const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");

const { pool, isAuthenticated } = require("./shared");

// 3.2.5 PDF 감정서 다운로드
router.get(
  "/:certificateNumber/download",
  isAuthenticated,
  async (req, res) => {
    const { certificateNumber } = req.params;
    const user_id = req.session.user.id;
    let conn;
    try {
      conn = await pool.getConnection();
      const [rows] = await conn.query(
        `SELECT c.*, 
              a.brand, a.model_name, a.category, a.result as appraisal_result, 
              a.images as appraisal_images, a.result_notes as appraisal_result_notes
       FROM certificates c
       JOIN appraisals a ON c.appraisal_id = a.id
       WHERE c.certificate_number = ?`,
        [certificateNumber],
      );

      if (rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 감정서를 찾을 수 없습니다.",
          code: "NOT_FOUND",
        });
      }
      const certData = rows[0];

      if (
        certData.user_id !== user_id &&
        req.session.user &&
        req.session.user.role !== "admin"
      ) {
        return res.status(403).json({
          success: false,
          message: "다운로드 권한이 없습니다.",
          code: "FORBIDDEN",
        });
      }

      const doc = new PDFDocument({ margin: 50, font: "Helvetica" });

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="CAS_Certificate_${certificateNumber.replace(
          /-/g,
          "_",
        )}.pdf"`,
      );
      doc.pipe(res);

      doc
        .fontSize(20)
        .text("CAS 명품 감정 시스템 - 공식 감정서", { align: "center" });
      doc.moveDown(2);

      doc.fontSize(12).text(`감정서 번호: ${certData.certificate_number}`);
      doc.text(
        `발급일: ${
          certData.issued_date
            ? new Date(certData.issued_date).toLocaleDateString("ko-KR")
            : "미발급"
        }`,
      );
      doc.text(
        `감정 유형: ${
          certData.type === "physical" ? "실물 감정서" : "디지털 감정서"
        }`,
      );
      doc.moveDown();

      doc.fontSize(14).text("감정 대상 정보", { underline: true });
      doc.moveDown(0.5);
      doc
        .fontSize(11)
        .text(`브랜드: ${certData.brand || "정보 없음"}`)
        .text(`모델명: ${certData.model_name || "정보 없음"}`)
        .text(`카테고리: ${certData.category || "정보 없음"}`);
      doc.moveDown();

      doc.fontSize(14).text("감정 결과", { underline: true });
      doc.moveDown(0.5);
      let resultText = "결과 정보 없음";
      let resultColor = "black";
      if (certData.appraisal_result === "authentic") {
        resultText = "정품 (Authentic)";
        resultColor = "green";
      } else if (certData.appraisal_result === "fake") {
        resultText = "가품 (Counterfeit)";
        resultColor = "red";
      } else if (certData.appraisal_result === "uncertain") {
        resultText = "판단 보류 (Uncertain)";
        resultColor = "orange";
      }
      doc
        .fontSize(16)
        .fillColor(resultColor)
        .text(resultText, { align: "center" });
      doc.fillColor("black");
      doc.moveDown(0.5);
      if (certData.appraisal_result_notes) {
        doc
          .fontSize(10)
          .text(`감정사 소견: ${certData.appraisal_result_notes}`);
      }
      doc.moveDown();

      const images = certData.appraisal_images
        ? JSON.parse(certData.appraisal_images)
        : [];
      if (images.length > 0) {
        const imagePath = path.join(process.cwd(), "public", images[0]);
        if (fs.existsSync(imagePath)) {
          doc
            .addPage()
            .fontSize(14)
            .text("참고 이미지", { underline: true })
            .moveDown(0.5);
          doc.image(imagePath, {
            fit: [400, 300],
            align: "center",
            valign: "center",
          });
          doc.moveDown();
        }
      }

      doc.addPage();
      const pageHeight = doc.page.height;
      doc
        .fontSize(8)
        .text(
          "본 감정서는 CAS 명품 감정 시스템에 의해 발급되었습니다.",
          50,
          pageHeight - 100,
          { align: "center" },
        );
      doc.text(`고유 확인 코드: ${certData.verification_code || "N/A"}`, {
        align: "center",
      });
      doc.text(
        `온라인 확인: ${process.env.FRONTEND_URL}/appr/result-detail/${certificateNumber}`,
        {
          align: "center",
          link: `${process.env.FRONTEND_URL}/appr/result-detail/${certificateNumber}`,
          underline: true,
        },
      );

      doc.end();
    } catch (error) {
      console.error("PDF 감정서 다운로드 중 오류:", error);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          message: "PDF 감정서 다운로드 중 오류가 발생했습니다.",
          code: "SERVER_ERROR",
        });
      }
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;

