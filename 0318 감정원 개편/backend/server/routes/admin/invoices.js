const express = require("express");
const path = require("path");

const { pool } = require("../../utils/DB");
const { requireAdmin } = require("../../utils/adminAuth");

const router = express.Router();

const isAdmin = requireAdmin;

router.get("/transactions", isAdmin, (req, res) => {
  res.sendFile(path.join(process.cwd(), "pages", "admin", "transactions.html"));
});

router.get("/invoices", isAdmin, async (req, res) => {
  try {
    const { page = 1, limit = 20, auc_num, status, startDate, endDate } =
      req.query;

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const offset = (pageNum - 1) * limitNum;

    const queryParams = [];

    let query = `
      SELECT 
        id, 
        date, 
        auc_num, 
        status, 
        amount
      FROM invoices
      WHERE 1=1
    `;

    if (auc_num) {
      query += ` AND auc_num = ?`;
      queryParams.push(auc_num);
    }

    if (status) {
      query += ` AND status = ?`;
      queryParams.push(status);
    }

    if (startDate) {
      query += ` AND date >= ?`;
      queryParams.push(startDate);
    }

    if (endDate) {
      query += ` AND date <= ?`;
      queryParams.push(endDate);
    }

    query += ` ORDER BY date DESC`;
    query += ` LIMIT ? OFFSET ?`;
    queryParams.push(limitNum, offset);

    let countQuery = `
      SELECT COUNT(*) as total
      FROM invoices
      WHERE 1=1
    `;

    if (auc_num) {
      countQuery += ` AND auc_num = ?`;
    }
    if (status) {
      countQuery += ` AND status = ?`;
    }
    if (startDate) {
      countQuery += ` AND date >= ?`;
    }
    if (endDate) {
      countQuery += ` AND date <= ?`;
    }

    const countParams = queryParams.slice(0, queryParams.length - 2);

    const [rows] = await pool.query(query, queryParams);
    const [countResult] = await pool.query(countQuery, countParams);

    const total = countResult[0].total;
    const totalPages = Math.ceil(total / limitNum);

    res.json({
      invoices: rows,
      pagination: {
        total,
        totalPages,
        currentPage: pageNum,
        limit: limitNum,
      },
    });
  } catch (error) {
    console.error("Error fetching invoices:", error);
    res
      .status(500)
      .json({ message: "인보이스 목록을 불러오는 중 오류가 발생했습니다." });
  }
});

module.exports = router;

