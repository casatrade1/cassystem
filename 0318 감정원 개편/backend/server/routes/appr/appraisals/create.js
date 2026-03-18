const express = require("express");
const router = express.Router();

const { pool, isAuthenticated, uuidv4, generateCertificateNumber } = require("./shared");

// 감정 신청 - POST /api/appr/appraisals
router.post("/", isAuthenticated, async (req, res) => {
  let conn;
  try {
    const {
      appraisal_type,
      brand,
      model_name,
      category,
      remarks,
      product_link,
      platform,
      purchase_year,
      components_included,
      delivery_info,
    } = req.body;

    // 필수 필드 검증
    if (!appraisal_type || !brand || !model_name || !category) {
      return res.status(400).json({
        success: false,
        message: "필수 입력 항목이 누락되었습니다.",
      });
    }

    // 퀵링크 감정에는 product_link가 필수
    if (appraisal_type === "quicklink" && !product_link) {
      return res.status(400).json({
        success: false,
        message: "퀵링크 감정에는 상품 링크가 필요합니다.",
      });
    }

    // 오프라인 감정에는 delivery_info가 필수
    if (appraisal_type === "offline" && !delivery_info) {
      return res.status(400).json({
        success: false,
        message: "오프라인 감정에는 배송 정보가 필요합니다.",
      });
    }

    conn = await pool.getConnection();

    // 사용자 ID 가져오기
    const user_id = req.session.user.id;

    // 사용자 크레딧 확인 (퀵링크 감정인 경우)
    if (appraisal_type === "quicklink") {
      const [userCredit] = await conn.query(
        "SELECT quick_link_credits_remaining, quick_link_monthly_limit FROM appr_users WHERE user_id = ?",
        [user_id]
      );

      if (
        userCredit.length === 0 ||
        userCredit[0].quick_link_credits_remaining <= 0
      ) {
        return res.status(403).json({
          success: false,
          message: "퀵링크 감정에 필요한 크레딧이 부족합니다.",
        });
      }
    }

    // 감정 ID 생성
    const appraisal_id = uuidv4();

    // 새로운 인증서 번호 생성 (CAS + 6자리 숫자)
    const certificate_number = await generateCertificateNumber(conn);

    // 감정 데이터 저장
    await conn.query(
      `INSERT INTO appraisals (
        id, user_id, appraisal_type, brand, model_name, category, 
        remarks, product_link, platform, purchase_year, 
        components_included, delivery_info, status, result,
        certificate_number
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        appraisal_id,
        user_id,
        appraisal_type,
        brand,
        model_name,
        category,
        remarks || null,
        product_link || null,
        platform || null,
        purchase_year || null,
        components_included ? JSON.stringify(components_included) : null,
        delivery_info ? JSON.stringify(delivery_info) : null,
        "pending",
        "pending",
        certificate_number,
      ]
    );

    res.status(201).json({
      success: true,
      appraisal: {
        id: appraisal_id,
        certificate_number,
        appraisal_type,
        status: "pending",
        created_at: new Date(),
      },
    });
  } catch (err) {
    console.error("감정 신청 처리 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: err.message || "감정 신청 처리 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
