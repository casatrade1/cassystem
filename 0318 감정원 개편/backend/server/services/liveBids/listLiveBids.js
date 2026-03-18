const {
  ensureAllowDirectFinalLiveBidColumn,
} = require("../../utils/userBidPermissions");

async function listLiveBids({ query, user, pool, isAdminUser, shippingStatuses }) {
  const {
    search,
    status,
    aucNum,
    page = 1,
    limit = 10,
    fromDate,
    toDate,
    sortBy = "original_scheduled_date",
    sortOrder = "desc",
  } = query;

  // limit=0일 때는 페이지네이션 적용하지 않음
  const usesPagination = parseInt(limit) !== 0;
  const offset = usesPagination ? (page - 1) * limit : 0;

  const userId = user?.id;
  const repairInspectionCondition = `(
    UPPER(TRIM(COALESCE(rc.case_state, ''))) = 'PROPOSED'
    OR UPPER(TRIM(COALESCE(rc.case_state, ''))) IN ('READY_TO_SEND', 'REJECTED')
    OR (
      UPPER(TRIM(COALESCE(rc.decision_type, ''))) = 'EXTERNAL'
      AND UPPER(TRIM(COALESCE(rc.case_state, ''))) = 'DRAFT'
    )
  )`;

  // Prepare base query
  let queryConditions = ["1=1"];
  let queryParams = [];

  // 검색 조건 추가
  if (search) {
    const searchTerm = `%${search}%`;
    const compactSearchTerm = `%${String(search).replace(/\s+/g, "")}%`;
    queryConditions.push(
      "((CONVERT(b.item_id USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(i.original_title USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(i.title USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(i.brand USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(i.category USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(i.additional_info USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(u.login_id USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(u.company_name USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR REPLACE((CONVERT(u.company_name USING utf8mb4) COLLATE utf8mb4_unicode_ci), _utf8mb4' ' COLLATE utf8mb4_unicode_ci, _utf8mb4'' COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(wms.internal_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(wms.external_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(wmsi.internal_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci) OR (CONVERT(wmsi.external_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci) LIKE (CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci))",
    );
    queryParams.push(
      searchTerm,
      searchTerm,
      searchTerm,
      searchTerm,
      searchTerm,
      searchTerm,
      searchTerm,
      searchTerm,
      compactSearchTerm,
      searchTerm,
      searchTerm,
      searchTerm,
      searchTerm,
    );
  }

  // Add status filter if provided
  if (status) {
    const statusArray = status.split(",").map((s) => s.trim());
    const shippingFilters = statusArray.filter((s) => shippingStatuses.has(s));
    const bidFilters = statusArray.filter(
      (s) => !shippingStatuses.has(s) && s !== "inspection",
    );
    const clauses = [];

    if (statusArray.includes("inspection")) {
      clauses.push(
        `(b.status = 'completed' AND ${repairInspectionCondition} AND COALESCE(b.shipping_status, 'pending') NOT IN ('shipped', 'completed') AND COALESCE(wms.current_location_code, wmsi.current_location_code, '') <> 'OUTBOUND_ZONE')`,
      );
    }

    if (shippingFilters.includes("domestic_arrived")) {
      clauses.push(
        `(b.status = 'completed' AND b.shipping_status = 'domestic_arrived' AND NOT ${repairInspectionCondition})`,
      );
    }

    const normalShippingFilters = shippingFilters.filter(
      (value) => value !== "domestic_arrived",
    );
    if (normalShippingFilters.length > 0) {
      const placeholders = normalShippingFilters.map(() => "?").join(",");
      clauses.push(
        `(b.status = 'completed' AND b.shipping_status IN (${placeholders}))`,
      );
      queryParams.push(...normalShippingFilters);
    }

    if (bidFilters.length > 0) {
      const placeholders = bidFilters.map(() => "?").join(",");
      clauses.push(`b.status IN (${placeholders})`);
      queryParams.push(...bidFilters);
    }

    if (clauses.length > 0) {
      queryConditions.push(`(${clauses.join(" OR ")})`);
    }
  }

  if (aucNum) {
    const aucNumArray = aucNum.split(",");

    if (aucNumArray.length === 1) {
      queryConditions.push("i.auc_num = ?");
      queryParams.push(aucNum);
    } else {
      const placeholders = aucNumArray.map(() => "?").join(",");
      queryConditions.push(`i.auc_num IN (${placeholders})`);
      queryParams.push(...aucNumArray);
    }
  }

  // 시작 날짜 필터 추가
  if (fromDate) {
    queryConditions.push("b.updated_at >= ?");
    queryParams.push(fromDate);
  }

  // 종료 날짜 필터 추가
  if (toDate) {
    queryConditions.push("b.updated_at <= ?");
    queryParams.push(toDate);
  }

  // Regular users can only see their own bids, admins can see all
  if (!isAdminUser(user)) {
    queryConditions.push("b.user_id = ?");
    queryParams.push(userId);
  }

  const whereClause = queryConditions.join(" AND ");

  // Count query for pagination
  const countQuery = `
    SELECT COUNT(*) as total 
    FROM live_bids b
    LEFT JOIN crawled_items i ON b.item_id = i.item_id
    LEFT JOIN users u ON b.user_id = u.id
    LEFT JOIN (
      SELECT
        source_bid_type,
        source_bid_id,
        MAX(id) AS wms_item_id,
        MAX(internal_barcode) AS internal_barcode,
        MAX(external_barcode) AS external_barcode,
        MAX(current_location_code) AS current_location_code
      FROM wms_items
      GROUP BY source_bid_type, source_bid_id
    ) wms ON wms.source_bid_type = 'live' AND wms.source_bid_id = b.id
    LEFT JOIN wms_repair_cases rc ON rc.item_id = wms.wms_item_id
    LEFT JOIN (
      SELECT
        source_item_id,
        MAX(internal_barcode) AS internal_barcode,
        MAX(external_barcode) AS external_barcode,
        MAX(current_location_code) AS current_location_code
      FROM wms_items
      WHERE source_item_id IS NOT NULL
      GROUP BY source_item_id
    ) wmsi ON wmsi.source_item_id = b.item_id
    WHERE ${whereClause}
  `;

  // Main query with JOIN
  const mainQuery = `
    SELECT 
      b.*,
      rc.case_state AS repair_case_state,
      rc.decision_type AS repair_decision_type,
      ds.exchange_rate AS settlement_exchange_rate,
      COALESCE(wms.internal_barcode, wmsi.internal_barcode) AS wms_internal_barcode,
      COALESCE(wms.current_location_code, wmsi.current_location_code) AS wms_location_code,
      i.item_id, i.original_title, i.auc_num, i.category, i.brand, i.rank,
      i.starting_price, i.scheduled_date, i.image, i.original_scheduled_date, i.title, i.additional_info,
      u.company_name, u.login_id, ap.allow_direct_final_live_bid
    FROM live_bids b
    LEFT JOIN crawled_items i ON b.item_id = i.item_id
    LEFT JOIN users u ON b.user_id = u.id
    LEFT JOIN admin_panel_permissions ap ON ap.user_id = u.id
    LEFT JOIN daily_settlements ds
      ON ds.user_id = b.user_id
     AND ds.settlement_date = DATE(i.scheduled_date)
    LEFT JOIN (
      SELECT
        source_bid_type,
        source_bid_id,
        MAX(id) AS wms_item_id,
        MAX(internal_barcode) AS internal_barcode,
        MAX(external_barcode) AS external_barcode,
        MAX(current_location_code) AS current_location_code
      FROM wms_items
      GROUP BY source_bid_type, source_bid_id
    ) wms ON wms.source_bid_type = 'live' AND wms.source_bid_id = b.id
    LEFT JOIN wms_repair_cases rc ON rc.item_id = wms.wms_item_id
    LEFT JOIN (
      SELECT
        source_item_id,
        MAX(internal_barcode) AS internal_barcode,
        MAX(external_barcode) AS external_barcode,
        MAX(current_location_code) AS current_location_code
      FROM wms_items
      WHERE source_item_id IS NOT NULL
      GROUP BY source_item_id
    ) wmsi ON wmsi.source_item_id = b.item_id
    WHERE ${whereClause}
  `;

  // 정렬 기준 설정
  let orderByColumn;
  switch (sortBy) {
    case "original_scheduled_date":
      orderByColumn = "i.original_scheduled_date";
      break;
    case "updated_at":
      orderByColumn = "b.updated_at";
      break;
    case "original_title":
      orderByColumn = "i.original_title";
      break;
    default:
      orderByColumn = "i.original_scheduled_date"; // 기본값
      break;
  }

  // 정렬 방향 설정
  const direction = sortOrder.toUpperCase() === "ASC" ? "ASC" : "DESC";

  // 정렬 쿼리 추가
  const orderByClause = ` ORDER BY ${orderByColumn} ${direction}`;

  let finalQuery = mainQuery + orderByClause;
  let finalQueryParams;

  // 페이지네이션 추가 (limit=0이 아닌 경우에만)
  if (usesPagination) {
    const paginationClause = " LIMIT ? OFFSET ?";
    finalQuery += paginationClause;
    finalQueryParams = [...queryParams, parseInt(limit), parseInt(offset)];
  } else {
    finalQueryParams = [...queryParams];
  }

  const connection = await pool.getConnection();

  try {
    await ensureAllowDirectFinalLiveBidColumn(pool);

    // Get total count
    const [countResult] = await connection.query(countQuery, queryParams);
    const total = countResult[0].total;
    const totalPages = usesPagination ? Math.ceil(total / limit) : 1;

    // Get bids with item details in a single query
    const [rows] = await connection.query(finalQuery, finalQueryParams);

    // Format result to match expected structure
    const bidsWithItems = rows.map((row) => {
      const bid = {
        id: row.id,
        item_id: row.item_id,
        user_id: row.user_id,
        login_id: row.login_id,
        company_name: row.company_name,
        first_price: row.first_price,
        second_price: row.second_price,
        final_price: row.final_price,
        status: row.status,
        shipping_status: row.shipping_status || "pending",
        created_at: row.created_at,
        updated_at: row.updated_at,
        completed_at: row.completed_at,
        winning_price: row.winning_price,
        settlement_exchange_rate: row.settlement_exchange_rate,
        notification_sent_at: row.notification_sent_at,
        appr_id: row.appr_id,
        repair_requested_at: row.repair_requested_at,
        repair_details: row.repair_details,
        repair_fee: row.repair_fee,
        repair_case_state: row.repair_case_state || null,
        repair_decision_type: row.repair_decision_type || null,
        internal_barcode: row.wms_internal_barcode || null,
        wms_location_code: row.wms_location_code || null,
        allow_direct_final_live_bid:
          Number(row.allow_direct_final_live_bid || 0) === 1,
      };

      // Only include item if it exists
      let item = null;
      if (row.item_id) {
        item = {
          item_id: row.item_id,
          original_title: row.original_title,
          title: row.title,
          auc_num: row.auc_num,
          category: row.category,
          brand: row.brand,
          rank: row.rank,
          starting_price: row.starting_price,
          scheduled_date: row.scheduled_date,
          original_scheduled_date: row.original_scheduled_date,
          image: row.image,
          additional_info: row.additional_info,
        };
      }

      return {
        ...bid,
        item: item,
      };
    });

    return {
      count: bidsWithItems.length,
      total: total,
      totalPages: totalPages,
      currentPage: parseInt(page),
      bids: bidsWithItems,
    };
  } finally {
    connection.release();
  }
}

module.exports = {
  listLiveBids,
};
