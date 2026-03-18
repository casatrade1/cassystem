const express = require("express");
const { pool } = require("./shared");
const {
  ensureAllowDirectFinalLiveBidColumn,
} = require("../../utils/userBidPermissions");

const router = express.Router();

router.get("/user", async (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ message: "인증되지 않은 사용자입니다." });
  }

  let conn;
  try {
    await ensureAllowDirectFinalLiveBidColumn(pool);
    conn = await pool.getConnection();
    const [rows] = await conn.query(
      "SELECT allow_direct_final_live_bid FROM admin_panel_permissions WHERE user_id = ? LIMIT 1",
      [req.session.user.id],
    );

    const allowDirectFinalLiveBid =
      Number(rows?.[0]?.allow_direct_final_live_bid || 0) === 1 ? 1 : 0;
    req.session.user.allow_direct_final_live_bid = allowDirectFinalLiveBid;

    return res.json({
      user: {
        ...req.session.user,
        allow_direct_final_live_bid: allowDirectFinalLiveBid,
      },
    });
  } catch (error) {
    console.error("사용자 세션 조회 오류:", error);
    return res.json({ user: req.session.user });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
