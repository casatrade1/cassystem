const express = require("express");
const router = express.Router();

const { pool, isAuthenticated, isAdmin } = require("./shared");

/** * GET /api/deposits/admin/user/:userId
 * 특정 유저의 예치금/한도 정보 조회
 */
router.get(
  "/admin/user/:userId",
  isAuthenticated,
  isAdmin,
  async (req, res) => {
    const { userId } = req.params;

    try {
      const [accounts] = await pool.query(
        `SELECT account_type, deposit_balance, daily_limit, daily_used, limit_reset_date
       FROM user_accounts
       WHERE user_id = ?`,
        [userId],
      );

      if (accounts.length === 0) {
        // 계정이 없으면 기본값 반환
        return res.status(200).json({
          account_type: "individual",
          deposit_balance: 0,
          daily_limit: 0,
          daily_used: 0,
          limit_reset_date: null,
        });
      }

      res.status(200).json(accounts[0]);
    } catch (err) {
      console.error("Get user account error:", err);
      res.status(500).json({ message: "Internal server error" });
    }
  },
);

/** * PUT /api/deposits/admin/user-settings (Admin only)
 * 관리자: 유저 계정 타입 및 한도 설정
 */
router.put(
  "/admin/user-settings",
  isAuthenticated,
  isAdmin,
  async (req, res) => {
    const { user_id, account_type, daily_limit } = req.body;

    if (!user_id || !account_type) {
      return res
        .status(400)
        .json({ message: "User ID and account type are required" });
    }

    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();

      // 1. user_accounts가 있는지 확인하고 없으면 생성 (방어 코드)
      const [check] = await connection.query(
        "SELECT user_id FROM user_accounts WHERE user_id = ?",
        [user_id],
      );

      if (check.length === 0) {
        // 계정이 없으면 기본값으로 생성
        await connection.query(
          "INSERT INTO user_accounts (user_id, account_type) VALUES (?, ?)",
          [user_id, account_type],
        );
      }

      // 2. 정보 업데이트
      // account_type 변경 및 daily_limit 변경 (corporate일 때만 limit 적용)
      let limitToSet = 0;
      if (account_type === "corporate") {
        limitToSet = daily_limit || 0;
      }

      await connection.query(
        `UPDATE user_accounts 
       SET account_type = ?,
           daily_limit = ?,
           updated_at = NOW()
       WHERE user_id = ?`,
        [account_type, limitToSet, user_id],
      );

      await connection.commit();

      console.log(
        `[Admin] Updated user ${user_id}: ${account_type}, Limit: ${limitToSet}`,
      );

      res.json({
        message: "User settings updated successfully",
        user_id,
        account_type,
        daily_limit: limitToSet,
      });
    } catch (err) {
      await connection.rollback();
      console.error("User settings update error:", err);
      res.status(500).json({ message: "Failed to update user settings" });
    } finally {
      connection.release();
    }
  },
);

module.exports = router;

