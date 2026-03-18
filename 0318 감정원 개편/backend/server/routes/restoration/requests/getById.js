const express = require("express");

const { pool, isAuthenticated } = require("../shared");

const router = express.Router();

// 3.3.4 복원 요청 상세 정보 조회
router.get("/requests/:requestId", isAuthenticated, async (req, res) => {
  const { requestId } = req.params;
  const user_id = req.session.user.id;

  let conn;
  try {
    conn = await pool.getConnection();
    const [rows] = await conn.query(
      `SELECT 
         rr.*, 
         a.brand, a.model_name, a.category, a.images as appraisal_images
       FROM restoration_requests rr
       JOIN appraisals a ON rr.appraisal_id = a.id
       WHERE rr.id = ?`,
      [requestId],
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "해당 복원 요청을 찾을 수 없습니다.",
        code: "NOT_FOUND",
      });
    }
    const requestData = rows[0];

    if (requestData.user_id !== user_id && req.session.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "접근 권한이 없습니다.",
        code: "FORBIDDEN",
      });
    }

    res.json({
      success: true,
      request: {
        id: requestData.id,
        status: requestData.status,
        total_price: requestData.total_price,
        appraisal: {
          appraisal_id: requestData.appraisal_id,
          brand: requestData.brand,
          model_name: requestData.model_name,
          category: requestData.category,
          images: requestData.appraisal_images
            ? JSON.parse(requestData.appraisal_images)
            : [],
        },
        items: requestData.items ? JSON.parse(requestData.items) : [],
        delivery_info: requestData.delivery_info
          ? JSON.parse(requestData.delivery_info)
          : null,
        payment_info: requestData.payment_info
          ? JSON.parse(requestData.payment_info)
          : null,
        created_at: requestData.created_at,
        updated_at: requestData.updated_at,
        estimated_completion_date: requestData.estimated_completion_date,
      },
    });
  } catch (error) {
    console.error("복원 요청 상세 조회 중 오류:", error);
    res.status(500).json({
      success: false,
      message: "복원 요청 상세 조회 중 오류가 발생했습니다.",
      code: "SERVER_ERROR",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
