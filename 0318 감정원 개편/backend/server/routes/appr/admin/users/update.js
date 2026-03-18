const express = require("express");

const { pool, isAuthenticated, isAdmin } = require("../shared");

const router = express.Router();

// 회원 정보 수정 - PUT /api/appr/admin/users/:id
router.put("/users/:id", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    const user_id = req.params.id;
    const {
      tier,
      quick_link_credits_remaining,
      quick_link_monthly_limit,
      offline_appraisal_fee,
      quick_link_subscription_type,
      quick_link_subscription_expires_at,
    } = req.body;

    conn = await pool.getConnection();

    // 사용자 존재 여부 확인
    const [userRows] = await conn.query("SELECT * FROM users WHERE id = ?", [
      user_id,
    ]);

    if (userRows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "사용자를 찾을 수 없습니다.",
      });
    }

    // appr_users 테이블에 사용자 존재 여부 확인
    const [apprUserRows] = await conn.query(
      "SELECT * FROM appr_users WHERE user_id = ?",
      [user_id],
    );

    if (apprUserRows.length === 0) {
      // 새 사용자 등록
      await conn.query(
        `INSERT INTO appr_users (
          user_id, tier, quick_link_credits_remaining, quick_link_monthly_limit,
          quick_link_subscription_type, quick_link_subscription_expires_at, offline_appraisal_fee
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          user_id,
          tier || "일반회원",
          quick_link_credits_remaining || 0,
          quick_link_monthly_limit || 0,
          quick_link_subscription_type || "free",
          quick_link_subscription_expires_at || null,
          offline_appraisal_fee || 38000,
        ],
      );
    } else {
      // 기존 사용자 정보 업데이트
      let updateQuery = "UPDATE appr_users SET ";
      const updateParams = [];
      const updates = [];

      if (tier !== undefined) {
        updates.push("tier = ?");
        updateParams.push(tier);
      }

      if (quick_link_credits_remaining !== undefined) {
        updates.push("quick_link_credits_remaining = ?");
        updateParams.push(quick_link_credits_remaining);
      }

      if (quick_link_monthly_limit !== undefined) {
        updates.push("quick_link_monthly_limit = ?");
        updateParams.push(quick_link_monthly_limit);
      }

      if (offline_appraisal_fee !== undefined) {
        updates.push("offline_appraisal_fee = ?");
        updateParams.push(offline_appraisal_fee);
      }

      if (quick_link_subscription_type !== undefined) {
        updates.push("quick_link_subscription_type = ?");
        updateParams.push(quick_link_subscription_type);
      }
      if (quick_link_subscription_expires_at !== undefined) {
        updates.push("quick_link_subscription_expires_at = ?");
        updateParams.push(quick_link_subscription_expires_at);
      }

      if (updates.length === 0) {
        return res.status(400).json({
          success: false,
          message: "업데이트할 정보가 없습니다.",
        });
      }

      updateQuery += updates.join(", ") + " WHERE user_id = ?";
      updateParams.push(user_id);

      await conn.query(updateQuery, updateParams);
    }

    // 업데이트된 사용자 정보 조회
    const [updatedRows] = await conn.query(
      `SELECT u.id, u.email, u.company_name, u.phone,
        a.tier, a.quick_link_credits_remaining, a.quick_link_monthly_limit,
        a.quick_link_subscription_type, a.quick_link_subscription_expires_at, a.offline_appraisal_fee
      FROM users u
      JOIN appr_users a ON u.id = a.user_id
      WHERE u.id = ?`,
      [user_id],
    );

    res.json({
      success: true,
      user: updatedRows[0],
    });
  } catch (err) {
    console.error("회원 정보 수정 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "회원 정보 수정 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
