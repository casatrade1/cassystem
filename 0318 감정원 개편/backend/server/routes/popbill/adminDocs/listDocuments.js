const express = require("express");

const { pool, isAdmin } = require("../shared");

const router = express.Router();

/**
 * GET /api/popbill/admin/documents
 * 발행 내역 조회 (관리자)
 */
router.get("/admin/documents", isAdmin, async (req, res) => {
  const { type, status, page = 1, limit = 20 } = req.query;

  const conn = await pool.getConnection();

  try {
    const where = [];
    const params = [];

    if (type) {
      where.push("type = ?");
      params.push(type);
    }

    if (status) {
      where.push("status = ?");
      params.push(status);
    }

    const whereClause = where.length > 0 ? "WHERE " + where.join(" AND ") : "";
    const offset = (page - 1) * limit;

    const [documents] = await conn.query(
      `SELECT * FROM popbill_documents ${whereClause} 
       ORDER BY created_at DESC 
       LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), offset],
    );

    const [countResult] = await conn.query(
      `SELECT COUNT(*) as total FROM popbill_documents ${whereClause}`,
      params,
    );

    res.status(200).json({
      documents,
      pagination: {
        total: countResult[0].total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(countResult[0].total / limit),
      },
    });
  } catch (err) {
    console.error("Error fetching documents:", err);
    res.status(500).json({ message: "문서 조회 중 오류가 발생했습니다." });
  } finally {
    conn.release();
  }
});

module.exports = router;
