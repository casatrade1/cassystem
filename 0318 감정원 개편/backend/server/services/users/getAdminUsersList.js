async function getAdminUsersList({ pool }) {
  let conn;
  try {
    conn = await pool.getConnection();

    // 회원 목록 조회 - normal 사용자만, 예치금/한도 + 최근 입찰/누적 입찰 통계 포함
    const [users] = await conn.query(
      `SELECT u.id, u.login_id, u.registration_date, u.email, u.business_number, u.company_name, 
       u.phone, u.address, u.created_at, u.is_active, u.commission_rate, u.document_type,
       ua.account_type, ua.deposit_balance, ua.daily_limit, ua.daily_used,
       COALESCE(bt.total_bid_count, 0) AS total_bid_count,
       COALESCE(bt.total_bid_jpy, 0) AS total_bid_jpy,
       lb.last_bid_at,
       lb.last_bid_type,
       lb.last_bid_id,
       lb.last_bid_item_id,
       CASE
         WHEN u.company_name REGEXP '-[A-Za-z0-9]+$' THEN 1
         ELSE 0
       END AS company_has_code,
       CASE
         WHEN u.company_name REGEXP '-[A-Za-z0-9]+$'
           THEN SUBSTRING_INDEX(u.company_name, '-', -1)
         ELSE NULL
       END AS company_code,
       CASE
         WHEN u.company_name REGEXP '-[A-Za-z0-9]+$'
           THEN SUBSTRING(
             u.company_name,
             1,
             CHAR_LENGTH(u.company_name) - CHAR_LENGTH(SUBSTRING_INDEX(u.company_name, '-', -1)) - 1
           )
         ELSE u.company_name
       END AS company_base_name,
       CASE
         WHEN lb.last_bid_at IS NOT NULL THEN TIMESTAMPDIFF(DAY, lb.last_bid_at, NOW())
         ELSE TIMESTAMPDIFF(DAY, COALESCE(u.registration_date, u.created_at), NOW())
       END AS no_bid_days,
       CASE
         WHEN u.is_active = 1
           AND (
             (lb.last_bid_at IS NOT NULL AND TIMESTAMPDIFF(DAY, lb.last_bid_at, NOW()) >= 50)
             OR
             (lb.last_bid_at IS NULL AND TIMESTAMPDIFF(DAY, COALESCE(u.registration_date, u.created_at), NOW()) >= 50)
           )
         THEN 1
         ELSE 0
       END AS deactivate_candidate,
       CASE
         WHEN lb.last_bid_at IS NULL
           THEN CONCAT('가입 후 ', TIMESTAMPDIFF(DAY, COALESCE(u.registration_date, u.created_at), NOW()), '일 무입찰')
         ELSE CONCAT('최근 입찰 후 ', TIMESTAMPDIFF(DAY, lb.last_bid_at, NOW()), '일 경과')
       END AS deactivate_reason,
       CASE
         WHEN YEAR(COALESCE(u.registration_date, u.created_at)) <= 2025
           THEN '주의: 구회원(보증금 환불/비활성 처리 여부 확인 필요)'
         ELSE ''
       END AS deactivate_note
       FROM users u
       LEFT JOIN user_accounts ua ON u.id = ua.user_id
       LEFT JOIN (
         SELECT
           user_id,
           COUNT(*) AS total_bid_count,
           COALESCE(SUM(amount_jpy), 0) AS total_bid_jpy
         FROM (
           SELECT
             user_id,
             COALESCE(
               CAST(REPLACE(COALESCE(winning_price, final_price, second_price, first_price), ',', '') AS DECIMAL(18,2)),
               0
             ) AS amount_jpy
           FROM live_bids
           WHERE user_id IS NOT NULL
             AND status = 'completed'
           UNION ALL
           SELECT
             user_id,
             COALESCE(
               CAST(REPLACE(COALESCE(winning_price, current_price), ',', '') AS DECIMAL(18,2)),
               0
             ) AS amount_jpy
           FROM direct_bids
           WHERE user_id IS NOT NULL
             AND status = 'completed'
         ) t
         GROUP BY user_id
       ) bt ON bt.user_id = u.id
       LEFT JOIN (
         SELECT
           t.user_id,
           MAX(t.bid_at) AS last_bid_at,
           SUBSTRING_INDEX(
             GROUP_CONCAT(t.bid_type ORDER BY t.bid_at DESC, t.bid_id DESC SEPARATOR ','),
             ',',
             1
           ) AS last_bid_type,
           SUBSTRING_INDEX(
             GROUP_CONCAT(t.bid_id ORDER BY t.bid_at DESC, t.bid_id DESC SEPARATOR ','),
             ',',
             1
           ) AS last_bid_id,
           SUBSTRING_INDEX(
             GROUP_CONCAT(t.item_id ORDER BY t.bid_at DESC, t.bid_id DESC SEPARATOR ','),
             ',',
             1
           ) AS last_bid_item_id
         FROM (
           SELECT user_id, 'live' AS bid_type, id AS bid_id, item_id, created_at AS bid_at
           FROM live_bids
           WHERE user_id IS NOT NULL
           UNION ALL
           SELECT user_id, 'direct' AS bid_type, id AS bid_id, item_id, created_at AS bid_at
           FROM direct_bids
           WHERE user_id IS NOT NULL
         ) t
         GROUP BY t.user_id
       ) lb ON lb.user_id = u.id
       WHERE u.role = 'normal' 
       ORDER BY u.created_at DESC`,
    );

    return users;
  } finally {
    if (conn) conn.release();
  }
}

async function getVipTop10({ pool }) {
  const [rows] = await pool.query(
    `
      SELECT
        ds.user_id,
        COALESCE(u.login_id, CONCAT('user#', ds.user_id)) AS login_id,
        COALESCE(u.company_name, '-') AS company_name,
        COUNT(*) AS completedCount,
        COALESCE(SUM(ds.total_amount), 0) AS totalRevenueKrw
      FROM daily_settlements ds
      LEFT JOIN users u ON u.id = ds.user_id
      WHERE ds.settlement_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
        AND ds.total_amount > 0
      GROUP BY ds.user_id, u.login_id, u.company_name
      ORDER BY totalRevenueKrw DESC
      LIMIT 10
      `,
  );

  return rows || [];
}

module.exports = { getAdminUsersList, getVipTop10 };
