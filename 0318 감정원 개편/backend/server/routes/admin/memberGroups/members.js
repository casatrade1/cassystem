const express = require("express");

const router = express.Router();

const {
  pool,
  isAdmin,
  ensureMemberGroupTables,
  normalizeUserIds,
} = require("./shared");

router.get("/member-groups/:id/members", isAdmin, async (req, res) => {
  try {
    await ensureMemberGroupTables();
    const groupId = parseInt(req.params.id, 10);
    if (!groupId)
      return res.status(400).json({ message: "유효하지 않은 그룹 ID입니다." });

    const [rows] = await pool.query(
      `SELECT u.id, u.login_id, u.company_name, u.registration_date, u.is_active,
              COALESCE(bt.total_bid_count, 0) AS total_bid_count,
              COALESCE(bt.total_bid_jpy, 0) AS total_bid_jpy,
              lb.last_bid_at
       FROM user_member_groups umg
       JOIN users u ON u.id = umg.user_id
       LEFT JOIN (
         SELECT user_id, COUNT(*) AS total_bid_count, COALESCE(SUM(amount_jpy), 0) AS total_bid_jpy
         FROM (
           SELECT user_id, COALESCE(CAST(REPLACE(COALESCE(winning_price,final_price,second_price,first_price), ',', '') AS DECIMAL(18,2)), 0) AS amount_jpy
           FROM live_bids WHERE user_id IS NOT NULL AND status = 'completed'
           UNION ALL
           SELECT user_id, COALESCE(CAST(REPLACE(COALESCE(winning_price,current_price), ',', '') AS DECIMAL(18,2)), 0) AS amount_jpy
           FROM direct_bids WHERE user_id IS NOT NULL AND status = 'completed'
         ) t GROUP BY user_id
       ) bt ON bt.user_id = u.id
       LEFT JOIN (
         SELECT user_id, MAX(bid_at) AS last_bid_at FROM (
           SELECT user_id, created_at AS bid_at FROM live_bids WHERE user_id IS NOT NULL
           UNION ALL SELECT user_id, created_at AS bid_at FROM direct_bids WHERE user_id IS NOT NULL
         ) t GROUP BY user_id
       ) lb ON lb.user_id = u.id
       WHERE umg.group_id = ?
       ORDER BY bt.total_bid_jpy DESC, u.login_id ASC`,
      [groupId],
    );
    res.json(rows);
  } catch (error) {
    console.error("member-groups members list error:", error);
    res.status(500).json({ message: "그룹 회원 목록 조회 실패" });
  }
});

router.post("/member-groups/:id/members", isAdmin, async (req, res) => {
  try {
    await ensureMemberGroupTables();
    const groupId = parseInt(req.params.id, 10);
    const userId = parseInt(req.body?.user_id, 10);
    if (!groupId || !userId)
      return res
        .status(400)
        .json({ message: "그룹 ID와 회원 ID가 필요합니다." });

    const [result] = await pool.query(
      "INSERT IGNORE INTO user_member_groups (user_id, group_id) VALUES (?, ?)",
      [userId, groupId],
    );
    res.status(201).json({ success: true, added: result.affectedRows > 0 });
  } catch (error) {
    console.error("member-groups add member error:", error);
    res.status(500).json({ message: "회원 추가 실패" });
  }
});

router.post("/member-groups/:id/members/batch", isAdmin, async (req, res) => {
  try {
    await ensureMemberGroupTables();
    const groupId = parseInt(req.params.id, 10);
    const userIds = normalizeUserIds(req.body?.user_ids);
    if (!groupId || userIds.length === 0) {
      return res
        .status(400)
        .json({ message: "그룹 ID와 user_ids 배열이 필요합니다." });
    }

    const userPlaceholders = userIds.map(() => "?").join(", ");
    const [existingUsers] = await pool.query(
      `SELECT id FROM users WHERE id IN (${userPlaceholders})`,
      userIds,
    );
    const existingUserIds = Array.isArray(existingUsers)
      ? existingUsers.map((r) => Number(r.id)).filter(Boolean)
      : [];

    if (!existingUserIds.length) {
      return res.status(400).json({ message: "추가 가능한 회원이 없습니다." });
    }

    const valuesSql = existingUserIds.map(() => "(?, ?)").join(", ");
    const params = [];
    existingUserIds.forEach((uid) => {
      params.push(uid, groupId);
    });

    const [result] = await pool.query(
      `INSERT IGNORE INTO user_member_groups (user_id, group_id) VALUES ${valuesSql}`,
      params,
    );

    res.status(201).json({
      success: true,
      requested: userIds.length,
      validUsers: existingUserIds.length,
      inserted: result.affectedRows,
    });
  } catch (error) {
    console.error("member-groups batch add members error:", error);
    res.status(500).json({ message: "회원 일괄 추가 실패" });
  }
});

router.post(
  "/member-groups/:id/members/batch-remove",
  isAdmin,
  async (req, res) => {
    try {
      await ensureMemberGroupTables();
      const groupId = parseInt(req.params.id, 10);
      const userIds = normalizeUserIds(req.body?.user_ids);
      if (!groupId || userIds.length === 0) {
        return res
          .status(400)
          .json({ message: "그룹 ID와 user_ids 배열이 필요합니다." });
      }

      const placeholders = userIds.map(() => "?").join(", ");
      const [result] = await pool.query(
        `DELETE FROM user_member_groups WHERE group_id = ? AND user_id IN (${placeholders})`,
        [groupId, ...userIds],
      );

      res.json({
        success: true,
        requested: userIds.length,
        removed: result.affectedRows || 0,
      });
    } catch (error) {
      console.error("member-groups batch remove members error:", error);
      res.status(500).json({ message: "회원 일괄 제거 실패" });
    }
  },
);

router.delete(
  "/member-groups/:id/members/:userId",
  isAdmin,
  async (req, res) => {
    try {
      await ensureMemberGroupTables();
      const groupId = parseInt(req.params.id, 10);
      const userId = parseInt(req.params.userId, 10);
      if (!groupId || !userId)
        return res
          .status(400)
          .json({ message: "그룹 ID와 회원 ID가 필요합니다." });

      const [result] = await pool.query(
        "DELETE FROM user_member_groups WHERE group_id = ? AND user_id = ?",
        [groupId, userId],
      );
      res.json({ success: true, removed: result.affectedRows > 0 });
    } catch (error) {
      console.error("member-groups remove member error:", error);
      res.status(500).json({ message: "회원 제거 실패" });
    }
  },
);

module.exports = router;

