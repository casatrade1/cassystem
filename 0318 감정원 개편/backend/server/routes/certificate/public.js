const express = require("express");
const router = express.Router();

const { pool } = require("./shared");

// 3.2.3 감정서 정보 조회 (공개)
router.get("/:certificateNumber", async (req, res) => {
  const { certificateNumber } = req.params;
  let conn;
  try {
    conn = await pool.getConnection();
    const [rows] = await conn.query(
      `SELECT 
         c.certificate_number, c.type, c.status, c.issued_date, c.verification_code,
         a.id as appraisal_id, a.brand, a.model_name, a.category, a.result as appraisal_result, 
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
    res.json({
      success: true,
      certificate: {
        certificate_number: certData.certificate_number,
        type: certData.type,
        status: certData.status,
        issued_date: certData.issued_date,
        appraisal: {
          appraisal_id: certData.appraisal_id,
          brand: certData.brand,
          model_name: certData.model_name,
          category: certData.category,
          result: certData.appraisal_result,
          images: certData.appraisal_images
            ? JSON.parse(certData.appraisal_images)
            : [],
          result_notes: certData.appraisal_result_notes,
        },
        verification_code: certData.verification_code,
      },
    });
  } catch (error) {
    console.error("감정서 조회 중 오류:", error);
    res.status(500).json({
      success: false,
      message: "감정서 조회 중 오류가 발생했습니다.",
      code: "SERVER_ERROR",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

