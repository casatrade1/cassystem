const express = require("express");

const router = express.Router();

const { pool, isAuthenticated, isAdmin } = require("../shared");

// 정품 구별법 목록 조회 - GET /api/appr/admin/authenticity-guides
router.get("/authenticity-guides", isAuthenticated, isAdmin, async (req, res) => {
  let conn;
  try {
    const { brand, is_active } = req.query;

    conn = await pool.getConnection();

    let query = `
      SELECT 
        id, brand, guide_type, title, description, 
        authentic_image, fake_image, is_active, created_at, updated_at
      FROM authenticity_guides
      WHERE 1=1
    `;

    const queryParams = [];

    if (brand) {
      query += " AND brand = ?";
      queryParams.push(brand);
    }

    if (is_active !== undefined) {
      query += " AND is_active = ?";
      queryParams.push(is_active === "true");
    }

    query += " ORDER BY brand, guide_type, created_at DESC";

    const [rows] = await conn.query(query, queryParams);

    res.json({
      success: true,
      guides: rows,
    });
  } catch (err) {
    console.error("정품 구별법 목록 조회 중 오류 발생:", err);
    res.status(500).json({
      success: false,
      message: "정품 구별법 목록 조회 중 서버 오류가 발생했습니다.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
