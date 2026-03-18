const express = require("express");
const router = express.Router();

const { pool, isAuthenticated, sanitizeDisplayModelName } = require("./shared");

// 마이페이지 종합 정보 - GET /api/appr/appraisals/my
router.get("/my", isAuthenticated, async (req, res) => {
  let conn;
  try {
    const user_id = req.session.user.id;

    conn = await pool.getConnection();

    // 사용자 기본 정보 조회 - business_number, company_name, address 추가
    const [users] = await conn.query(
      "SELECT id, email, company_name, phone, business_number, address, created_at FROM users WHERE id = ?",
      [user_id]
    );

    if (users.length === 0) {
      return res.status(404).json({
        success: false,
        message: "사용자 정보를 찾을 수 없습니다.",
      });
    }

    // 멤버십 정보 조회
    const [membershipRows] = await conn.query(
      `SELECT 
        tier, quick_link_credits_remaining, quick_link_monthly_limit,
        quick_link_subscription_type as subscription_type,
        quick_link_subscription_expires_at as subscription_expires_at,
        offline_appraisal_fee
      FROM appr_users WHERE user_id = ?`,
      [user_id]
    );

    const membership_info =
      membershipRows.length > 0
        ? membershipRows[0]
        : {
            tier: "일반회원",
            quick_link_credits_remaining: 0,
            quick_link_monthly_limit: 0,
            subscription_type: "free",
            subscription_expires_at: null,
            offline_appraisal_fee: 38000,
          };

    // 최근 감정 목록 조회
    const page = 1;
    const limit = 5;

    const [appraisals] = await conn.query(
      `SELECT 
        id, appraisal_type, brand, model_name, status, result, certificate_number,
        created_at, JSON_EXTRACT(images, '$[0]') as representative_image
      FROM appraisals 
      WHERE user_id = ?
      ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [user_id, limit, 0]
    );

    // 전체 감정 개수 조회
    const [countResult] = await conn.query(
      "SELECT COUNT(*) as total FROM appraisals WHERE user_id = ?",
      [user_id]
    );

    const total = countResult[0].total;

    res.json({
      success: true,
      user_info: users[0],
      membership_info,
      recent_appraisals: {
        appraisals: appraisals.map((row) => ({
          ...row,
          model_name: sanitizeDisplayModelName(row.brand, row.model_name),
          representative_image: row.representative_image
            ? JSON.parse(row.representative_image)
            : null,
        })),
        pagination: {
          currentPage: page,
          totalPages: Math.ceil(total / limit),
          totalItems: total,
          limit,
        },
      },
    });
  } catch (err) {
    console.error("마이페이지 정보 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "마이페이지 정보 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
