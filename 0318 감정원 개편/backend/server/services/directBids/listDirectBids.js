async function listDirectBids({
  query,
  user,
  pool,
  isAdminUser,
  shippingStatuses,
}) {
  const {
    search,
    status,
    aucNum,
    highestOnly,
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

  const connection = await pool.getConnection();
  const repairInspectionCondition = `(
    UPPER(TRIM(COALESCE(rc.case_state, ''))) = 'PROPOSED'
    OR UPPER(TRIM(COALESCE(rc.case_state, ''))) IN ('READY_TO_SEND', 'REJECTED')
    OR (
      UPPER(TRIM(COALESCE(rc.decision_type, ''))) = 'EXTERNAL'
      AND UPPER(TRIM(COALESCE(rc.case_state, ''))) = 'DRAFT'
    )
  )`;

  try {
    let mainQuery, countQuery;
    let queryParams = [];

    // 기본 쿼리 준비
    if (highestOnly === "true") {
      // 각 아이템별로 가장 높은 입찰가만 가져오기
      countQuery = `
        SELECT COUNT(*) as total
        FROM direct_bids d
        INNER JOIN (
          SELECT item_id, MAX(current_price) as max_price
          FROM direct_bids
          WHERE status = 'active'
          GROUP BY item_id
        ) m ON d.item_id = m.item_id AND d.current_price = m.max_price
        LEFT JOIN crawled_items i ON d.item_id = i.item_id
        LEFT JOIN users u ON d.user_id = u.id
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
        ) wms ON wms.source_bid_type = 'direct' AND wms.source_bid_id = d.id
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
        ) wmsi ON wmsi.source_item_id = d.item_id
        WHERE 1=1
      `;

      mainQuery = `
        SELECT 
          d.*,
          rc.case_state AS repair_case_state,
          rc.decision_type AS repair_decision_type,
          ds.exchange_rate AS settlement_exchange_rate,
          COALESCE(wms.internal_barcode, wmsi.internal_barcode) AS wms_internal_barcode,
          COALESCE(wms.current_location_code, wmsi.current_location_code) AS wms_location_code,
          i.item_id, i.original_title, i.auc_num, i.category, i.brand, i.rank,
          i.starting_price, i.scheduled_date, i.original_scheduled_date, i.image, i.title, i.additional_info,
          u.login_id, u.company_name
        FROM direct_bids d
        INNER JOIN (
          SELECT item_id, MAX(current_price) as max_price
          FROM direct_bids
          WHERE status = 'active'
          GROUP BY item_id
        ) m ON d.item_id = m.item_id AND d.current_price = m.max_price
        LEFT JOIN crawled_items i ON d.item_id = i.item_id
        LEFT JOIN users u ON d.user_id = u.id
        LEFT JOIN daily_settlements ds
          ON ds.user_id = d.user_id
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
        ) wms ON wms.source_bid_type = 'direct' AND wms.source_bid_id = d.id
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
        ) wmsi ON wmsi.source_item_id = d.item_id
        WHERE 1=1
      `;
    } else {
      countQuery = `
        SELECT COUNT(*) as total 
        FROM direct_bids d
        LEFT JOIN crawled_items i ON d.item_id = i.item_id
        LEFT JOIN users u ON d.user_id = u.id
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
        ) wms ON wms.source_bid_type = 'direct' AND wms.source_bid_id = d.id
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
        ) wmsi ON wmsi.source_item_id = d.item_id
        WHERE 1=1
      `;

      mainQuery = `
        SELECT 
          d.*,
          rc.case_state AS repair_case_state,
          rc.decision_type AS repair_decision_type,
          ds.exchange_rate AS settlement_exchange_rate,
          COALESCE(wms.internal_barcode, wmsi.internal_barcode) AS wms_internal_barcode,
          COALESCE(wms.current_location_code, wmsi.current_location_code) AS wms_location_code,
          i.item_id, i.original_title, i.auc_num, i.category, i.brand, i.rank,
          i.starting_price, i.scheduled_date, i.original_scheduled_date, i.image, i.title, i.additional_info,
          u.login_id, u.company_name
        FROM direct_bids d
        LEFT JOIN crawled_items i ON d.item_id = i.item_id
        LEFT JOIN users u ON d.user_id = u.id
        LEFT JOIN daily_settlements ds
          ON ds.user_id = d.user_id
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
        ) wms ON wms.source_bid_type = 'direct' AND wms.source_bid_id = d.id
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
        ) wmsi ON wmsi.source_item_id = d.item_id
        WHERE 1=1
      `;
    }

    // 검색 조건 추가
    if (search) {
      const searchTerm = `%${search}%`;
      const compactSearchTerm = `%${String(search).replace(/\s+/g, "")}%`;
      mainQuery += ` AND (
        CONVERT(i.original_title USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR 
        CONVERT(i.title USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(i.brand USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(i.category USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(i.additional_info USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(u.login_id USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(u.company_name USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        REPLACE(CONVERT(u.company_name USING utf8mb4), ' ', '') LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(d.item_id USING utf8mb4) LIKE CONVERT(? USING utf8mb4)
      )`;
      countQuery += ` AND (
        CONVERT(i.original_title USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR 
        CONVERT(i.title USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(i.brand USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(i.category USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(i.additional_info USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(u.login_id USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(u.company_name USING utf8mb4) LIKE CONVERT(? USING utf8mb4) OR
        REPLACE(CONVERT(u.company_name USING utf8mb4), ' ', '') LIKE CONVERT(? USING utf8mb4) OR
        CONVERT(d.item_id USING utf8mb4) LIKE CONVERT(? USING utf8mb4)
      )`;
      queryParams.push(
        searchTerm,
        searchTerm,
        searchTerm,
        searchTerm,
        searchTerm,
        searchTerm,
        searchTerm,
        compactSearchTerm,
        searchTerm,
      );
    }

    // status 조건 추가 (콤마로 분리하여 배열화)
    if (status) {
      const statusArray = status.split(",").map((s) => s.trim());

      const shippingStatusArray = statusArray.filter((s) =>
        shippingStatuses.has(s),
      );
      const bidFilters = statusArray.filter(
        (s) => !shippingStatuses.has(s) && s !== "inspection",
      );
      const statusClauses = [];

      if (statusArray.includes("inspection")) {
        statusClauses.push(
          `(d.status = 'completed' AND ${repairInspectionCondition} AND COALESCE(d.shipping_status, 'pending') NOT IN ('shipped', 'completed') AND COALESCE(wms.current_location_code, wmsi.current_location_code, '') <> 'OUTBOUND_ZONE')`,
        );
      }

      if (shippingStatusArray.includes("domestic_arrived")) {
        statusClauses.push(
          `(d.status = 'completed' AND d.shipping_status = 'domestic_arrived' AND NOT ${repairInspectionCondition})`,
        );
      }

      const normalShippingStatuses = shippingStatusArray.filter(
        (value) => value !== "domestic_arrived",
      );
      if (normalShippingStatuses.length > 0) {
        statusClauses.push(
          `(d.status = 'completed' AND d.shipping_status IN (${normalShippingStatuses
            .map(() => "?")
            .join(",")}))`,
        );
        queryParams.push(...normalShippingStatuses);
      }

      if (bidFilters.length > 0) {
        statusClauses.push(`d.status IN (${bidFilters.map(() => "?").join(",")})`);
        queryParams.push(...bidFilters);
      }

      if (statusClauses.length > 0) {
        mainQuery += ` AND (${statusClauses.join(" OR ")})`;
        countQuery += ` AND (${statusClauses.join(" OR ")})`;
      }
    }

    // aucNum 조건 추가
    if (aucNum) {
      mainQuery += " AND i.auc_num = ?";
      countQuery += " AND i.auc_num = ?";
      queryParams.push(aucNum);
    }

    // 날짜 필터링 추가
    if (fromDate) {
      mainQuery += " AND i.original_scheduled_date >= ?";
      countQuery += " AND i.original_scheduled_date >= ?";
      queryParams.push(fromDate);
    }

    if (toDate) {
      mainQuery += " AND i.original_scheduled_date <= ?";
      countQuery += " AND i.original_scheduled_date <= ?";
      queryParams.push(toDate);
    }

    // 일반 사용자는 본인 입찰만 조회, 관리자는 전체 조회
    if (!isAdminUser(user)) {
      mainQuery += " AND d.user_id = ?";
      countQuery += " AND d.user_id = ?";
      queryParams.push(userId);
    }

    // 정렬 조건 추가
    const sortColumnMap = {
      original_scheduled_date: "i.original_scheduled_date",
      scheduled_date: "i.scheduled_date",
      current_price: "d.current_price",
      created_at: "d.created_at",
      updated_at: "d.updated_at",
    };

    const sortField =
      sortColumnMap[sortBy] || sortColumnMap.original_scheduled_date;
    const order = sortOrder.toLowerCase() === "asc" ? "ASC" : "DESC";

    mainQuery += ` ORDER BY ${sortField} ${order}`;

    // 페이지네이션 적용
    if (usesPagination) {
      mainQuery += ` LIMIT ${parseInt(limit)} OFFSET ${parseInt(offset)}`;
    }

    // 카운트 쿼리 실행
    const [countResult] = await connection.query(countQuery, queryParams);
    const total = countResult[0].total;
    const totalPages = usesPagination ? Math.ceil(total / limit) : 1;

    // 메인 쿼리 실행
    const [rows] = await connection.query(mainQuery, queryParams);

    // Format result to match expected structure
    const bidsWithItems = rows.map((row) => {
      const bid = {
        id: row.id,
        item_id: row.item_id,
        user_id: row.user_id,
        login_id: row.login_id,
        company_name: row.company_name,
        current_price: row.current_price,
        status: row.status,
        shipping_status: row.shipping_status || "pending",
        submitted_to_platform: row.submitted_to_platform,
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
  listDirectBids,
};
