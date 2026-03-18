const express = require("express");

const {
  pool,
  requireAdminUser,
  invalidateUsersListCache,
} = require("../shared");

const router = express.Router();

// 회원 삭제 - 관리자 전용
router.delete("/:id", requireAdminUser, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const id = req.params.id;

    // 회원 존재 확인 - normal 사용자만
    const [existing] = await conn.query(
      "SELECT id FROM users WHERE id = ? AND role = 'normal'",
      [id],
    );
    if (existing.length === 0) {
      return res.status(404).json({ message: "회원을 찾을 수 없습니다." });
    }

    // 회원 삭제 - normal 사용자만
    await conn.query("DELETE FROM users WHERE id = ? AND role = 'normal'", [
      id,
    ]);

    invalidateUsersListCache();
    res.json({ message: "회원이 삭제되었습니다." });
  } catch (error) {
    console.error("회원 삭제 오류:", error);
    res.status(500).json({ message: "회원 삭제 중 오류가 발생했습니다." });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
