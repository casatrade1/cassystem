const express = require("express");
const router = express.Router();

const { pool, isAdmin } = require("./shared");

/**
 * GET /api/deposits/admin/transactions
 * 관리자: 모든 유저의 예치금 거래 내역 조회
 */
router.get("/admin/transactions", isAdmin, async (req, res) => {
  const { page = 1, limit = 20, status, keyword } = req.query;

  const offset = (parseInt(page) - 1) * parseInt(limit);

  try {
    let whereConditions = [];
    let queryParams = [];

    // 상태 필터
    if (status) {
      whereConditions.push("dt.status = ?");
      queryParams.push(status);
    }

    // 키워드 검색 (유저ID)
    if (keyword) {
      whereConditions.push("dt.user_id LIKE ?");
      queryParams.push(`%${keyword}%`);
    }

    const whereClause =
      whereConditions.length > 0
        ? `WHERE ${whereConditions.join(" AND ")}`
        : "";

    // 대기 중인 건수 조회
    const [pendingCount] = await pool.query(
      `SELECT COUNT(*) as count FROM deposit_transactions WHERE status = 'pending'`,
    );

    // 총 개수 조회
    const [countResult] = await pool.query(
      `SELECT COUNT(*) as total FROM deposit_transactions dt ${whereClause}`,
      queryParams,
    );

    const total = countResult[0].total;

    // 거래 내역 조회 + 발행 정보 포함
    const [transactions] = await pool.query(
      `SELECT dt.id, dt.user_id, u.login_id, u.company_name, dt.type, dt.amount, dt.balance_after, dt.status, dt.admin_memo, 
              dt.related_type, dt.related_id, dt.bank_tran_id, dt.description, dt.depositor_name, dt.created_at, dt.processed_at,
              pd.id as doc_id, pd.type as doc_type, pd.status as doc_status, pd.confirm_num, pd.error_message
      FROM deposit_transactions dt
      LEFT JOIN users u ON dt.user_id = u.id
      LEFT JOIN popbill_documents pd ON pd.related_type = 'deposit' AND pd.related_id = dt.id
      ${whereClause}
      ORDER BY dt.created_at DESC
      LIMIT ? OFFSET ?`,
      [...queryParams, parseInt(limit), offset],
    );

    res.json({
      transactions,
      pagination: {
        currentPage: parseInt(page),
        limit: parseInt(limit),
        totalItems: total,
        totalPages: Math.ceil(total / parseInt(limit)),
      },
      pendingCount: pendingCount[0].count,
    });
  } catch (err) {
    console.error("Admin transactions inquiry error:", err);
    res.status(500).json({
      message: "Failed to fetch transactions",
      error: err.message,
    });
  }
});

/**
 * GET /api/deposits/admin/settlements
 * 관리자: 모든 유저의 정산 내역 조회
 */
router.get("/admin/settlements", isAdmin, async (req, res) => {
  const { page = 1, limit = 20, status, keyword } = req.query;

  const offset = (parseInt(page) - 1) * parseInt(limit);

  try {
    let whereConditions = [];
    let queryParams = [];

    // 🔧 상태 필터 - payment_status로 변경
    if (status) {
      whereConditions.push("ds.payment_status = ?");
      queryParams.push(status);
    }

    // 키워드 검색 (유저ID 또는 날짜)
    if (keyword) {
      whereConditions.push("(ds.user_id LIKE ? OR ds.settlement_date LIKE ?)");
      queryParams.push(`%${keyword}%`, `%${keyword}%`);
    }

    const whereClause =
      whereConditions.length > 0
        ? `WHERE ${whereConditions.join(" AND ")}`
        : "";

    // 🔧 대기 중인 건수 조회 - payment_status로 변경
    const [pendingCount] = await pool.query(
      `SELECT COUNT(*) as count FROM daily_settlements WHERE payment_status = 'pending'`,
    );

    // 총 개수 조회
    const [countResult] = await pool.query(
      `SELECT COUNT(*) as total FROM daily_settlements ds ${whereClause}`,
      queryParams,
    );

    const total = countResult[0].total;

    // 🔧 정산 내역 조회 - payment_status 추가 + 발행 정보 포함
    const [settlements] = await pool.query(
      `SELECT ds.id, ds.user_id, u.login_id, u.company_name, u.business_number, ds.settlement_date, ds.final_amount, ds.completed_amount, 
              ds.payment_status, ds.admin_memo, ds.created_at, ds.paid_at, ds.depositor_name,
              pd.id as doc_id, pd.type as doc_type, pd.status as doc_status, pd.confirm_num, pd.error_message
       FROM daily_settlements ds
       LEFT JOIN users u ON ds.user_id = u.id
       LEFT JOIN popbill_documents pd ON pd.related_type = 'settlement' AND pd.related_id = ds.id
       ${whereClause}
       ORDER BY ds.settlement_date DESC
       LIMIT ? OFFSET ?`,
      [...queryParams, parseInt(limit), offset],
    );

    res.json({
      settlements,
      pagination: {
        currentPage: parseInt(page),
        limit: parseInt(limit),
        totalItems: total,
        totalPages: Math.ceil(total / parseInt(limit)),
      },
      pendingCount: pendingCount[0].count,
    });
  } catch (err) {
    console.error("Admin settlements inquiry error:", err);
    res.status(500).json({
      message: "Failed to fetch settlements",
      error: err.message,
    });
  }
});

module.exports = router;

