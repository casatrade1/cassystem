const express = require("express");

const router = express.Router();

const { pool, isAdmin, ensureMemberGroupTables } = require("./shared");

router.get("/member-groups", isAdmin, async (req, res) => {
  try {
    await ensureMemberGroupTables();
    const [rows] = await pool.query(
      "SELECT id, name, sort_order, created_at FROM member_groups ORDER BY sort_order ASC, name ASC",
    );
    res.json(rows);
  } catch (error) {
    console.error("member-groups list error:", error);
    res.status(500).json({ message: "그룹 목록 조회 실패" });
  }
});

router.post("/member-groups", isAdmin, async (req, res) => {
  try {
    await ensureMemberGroupTables();
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ message: "그룹명을 입력하세요." });

    const [maxRows] = await pool.query(
      "SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM member_groups",
    );
    const nextOrder = maxRows[0]?.next_order ?? 1;
    const [result] = await pool.query(
      "INSERT INTO member_groups (name, sort_order) VALUES (?, ?)",
      [name, nextOrder],
    );
    const [rows] = await pool.query(
      "SELECT id, name, sort_order, created_at FROM member_groups WHERE id = ?",
      [result.insertId],
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY")
      return res
        .status(400)
        .json({ message: "이미 같은 이름의 그룹이 있습니다." });
    console.error("member-groups create error:", error);
    res.status(500).json({ message: "그룹 생성 실패" });
  }
});

router.delete("/member-groups/:id", isAdmin, async (req, res) => {
  try {
    await ensureMemberGroupTables();
    const id = parseInt(req.params.id, 10);
    if (!id)
      return res.status(400).json({ message: "유효하지 않은 그룹 ID입니다." });

    const [result] = await pool.query(
      "DELETE FROM member_groups WHERE id = ?",
      [id],
    );
    if (result.affectedRows === 0)
      return res.status(404).json({ message: "그룹을 찾을 수 없습니다." });
    res.json({ success: true });
  } catch (error) {
    console.error("member-groups delete error:", error);
    res.status(500).json({ message: "그룹 삭제 실패" });
  }
});

module.exports = router;

