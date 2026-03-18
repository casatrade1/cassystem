const express = require("express");
const router = express.Router();

const { pool, isAdmin } = require("./shared");

// 활성 사용자 조회
router.get("/active-users", isAdmin, async (req, res) => {
  const connection = await pool.getConnection();

  try {
    // 각 테이블의 최근 활동 데이터 조회 (login_id 포함)
    const [liveBidUsers] = await connection.query(`
      SELECT lb.user_id, lb.updated_at, u.login_id
      FROM live_bids lb
      LEFT JOIN users u ON lb.user_id = u.id
      ORDER BY lb.updated_at DESC
    `);

    const [directBidUsers] = await connection.query(`
      SELECT db.user_id, db.updated_at, u.login_id
      FROM direct_bids db
      LEFT JOIN users u ON db.user_id = u.id
      ORDER BY db.updated_at DESC
    `);

    // 자바스크립트에서 데이터 가공
    const userActivities = {};

    // 현장 경매 활동 처리
    liveBidUsers.forEach((activity) => {
      const userId = activity.user_id;
      const activityTime = new Date(activity.updated_at);

      if (
        !userActivities[userId] ||
        new Date(userActivities[userId].last_activity) < activityTime
      ) {
        userActivities[userId] = {
          user_id: userId,
          login_id: activity.login_id,
          last_activity: activity.updated_at,
          bid_count: userActivities[userId]
            ? userActivities[userId].bid_count + 1
            : 1,
        };
      } else {
        userActivities[userId].bid_count++;
      }
    });

    // 직접 경매 활동 처리
    directBidUsers.forEach((activity) => {
      const userId = activity.user_id;
      const activityTime = new Date(activity.updated_at);

      if (
        !userActivities[userId] ||
        new Date(userActivities[userId].last_activity) < activityTime
      ) {
        userActivities[userId] = {
          user_id: userId,
          login_id: activity.login_id,
          last_activity: activity.updated_at,
          bid_count: userActivities[userId]
            ? userActivities[userId].bid_count + 1
            : 1,
        };
      } else {
        userActivities[userId].bid_count++;
      }
    });

    // 배열로 변환하고 최신 활동순으로 정렬
    const activeUsers = Object.values(userActivities)
      .sort((a, b) => new Date(b.last_activity) - new Date(a.last_activity))
      .slice(0, 5); // 상위 5명만 반환

    res.status(200).json(activeUsers);
  } catch (err) {
    console.error("Error fetching active users:", err);
    res.status(500).json({ message: "Error fetching active users" });
  } finally {
    connection.release();
  }
});

module.exports = router;

