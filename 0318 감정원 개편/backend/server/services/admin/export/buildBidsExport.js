async function buildBidsExport({
  query,
  pool,
  createWorkbook,
  formatDateForExcel,
  formatNumberForExcel,
  calculateTotalPrice,
  getExchangeRate,
  getStatusText,
}) {
  const {
    userId = "",
    brands = "",
    categories = "",
    status = "",
    aucNum = "",
    fromDate = "",
    toDate = "",
    sortBy = "original_scheduled_date",
    sortOrder = "desc",
    type = "", // live, direct, or empty for both
  } = query;

  const connection = await pool.getConnection();

  try {
    // 기본 환율 (스냅샷/날짜 환율 조회 실패 시 fallback)
    const defaultExchangeRate = await getExchangeRate();

    // 쿼리 조건 구성
    const queryConditions = ["1=1"];
    const queryParams = [];

    // 유저 필터 (빈 문자열 = 전체 유저)
    if (userId) {
      const userIdArray = userId.split(",");
      if (userIdArray.length === 1) {
        queryConditions.push("b.user_id = ?");
        queryParams.push(userId);
      } else {
        const placeholders = userIdArray.map(() => "?").join(",");
        queryConditions.push(`b.user_id IN (${placeholders})`);
        queryParams.push(...userIdArray);
      }
    }

    // 브랜드 필터 (빈 문자열 = 전체 브랜드)
    if (brands) {
      const brandArray = brands.split(",");
      if (brandArray.length === 1) {
        queryConditions.push("i.brand = ?");
        queryParams.push(brands);
      } else {
        const placeholders = brandArray.map(() => "?").join(",");
        queryConditions.push(`i.brand IN (${placeholders})`);
        queryParams.push(...brandArray);
      }
    }

    // 카테고리 필터 (빈 문자열 = 전체 카테고리)
    if (categories) {
      const categoryArray = categories.split(",");
      if (categoryArray.length === 1) {
        queryConditions.push("i.category = ?");
        queryParams.push(categories);
      } else {
        const placeholders = categoryArray.map(() => "?").join(",");
        queryConditions.push(`i.category IN (${placeholders})`);
        queryParams.push(...categoryArray);
      }
    }

    // 상태 필터 (빈 문자열 = 전체 상태)
    if (status) {
      const statusArray = status.split(",");
      if (statusArray.length === 1) {
        queryConditions.push("b.status = ?");
        queryParams.push(status);
      } else {
        const placeholders = statusArray.map(() => "?").join(",");
        queryConditions.push(`b.status IN (${placeholders})`);
        queryParams.push(...statusArray);
      }
    }

    // 출품사 필터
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

    // 날짜 필터
    if (fromDate) {
      queryConditions.push("i.scheduled_date >= ?");
      queryParams.push(fromDate);
    }
    if (toDate) {
      queryConditions.push("i.scheduled_date <= ?");
      queryParams.push(toDate);
    }

    const whereClause = queryConditions.join(" AND ");

    // 정렬 설정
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
        orderByColumn = "i.original_scheduled_date";
        break;
    }
    const direction = sortOrder.toUpperCase() === "ASC" ? "ASC" : "DESC";

    // 데이터 수집
    const allRows = [];

    // 현장 경매 데이터 (type이 비어있거나 'live'인 경우)
    if (!type || type === "live") {
      const liveQuery = `
        SELECT 
          'live' as type,
          b.id, b.status, b.user_id,
          b.first_price, b.second_price, b.final_price, b.winning_price,
          b.appr_id, b.repair_requested_at, b.repair_details, b.repair_fee,
          b.created_at, b.updated_at, b.completed_at,
          ds.exchange_rate as settlement_exchange_rate,
          i.item_id, i.original_title, i.title, i.brand, i.category, i.image,
          i.scheduled_date, i.original_scheduled_date, i.auc_num, i.rank, i.starting_price,
          u.login_id, u.company_name
        FROM live_bids b
        LEFT JOIN crawled_items i ON b.item_id = i.item_id
        LEFT JOIN users u ON b.user_id = u.id
        LEFT JOIN daily_settlements ds
          ON ds.user_id = b.user_id
         AND ds.settlement_date = DATE(i.scheduled_date)
        WHERE ${whereClause}
        ORDER BY ${orderByColumn} ${direction}
      `;

      const [liveRows] = await connection.query(liveQuery, queryParams);
      allRows.push(...liveRows);
    }

    // 직접 경매 데이터 (type이 비어있거나 'direct'인 경우)
    if (!type || type === "direct") {
      const directQuery = `
        SELECT 
          'direct' as type,
          b.id, b.status, b.user_id,
          NULL as first_price, NULL as second_price, 
          b.current_price as final_price, b.winning_price,
          b.appr_id, b.repair_requested_at, b.repair_details, b.repair_fee,
          b.submitted_to_platform,
          b.created_at, b.updated_at, b.completed_at,
          ds.exchange_rate as settlement_exchange_rate,
          i.item_id, i.original_title, i.title, i.brand, i.category, i.image,
          i.scheduled_date, i.original_scheduled_date, i.auc_num, i.rank, i.starting_price,
          u.login_id, u.company_name
        FROM direct_bids b
        LEFT JOIN crawled_items i ON b.item_id = i.item_id
        LEFT JOIN users u ON b.user_id = u.id
        LEFT JOIN daily_settlements ds
          ON ds.user_id = b.user_id
         AND ds.settlement_date = DATE(i.scheduled_date)
        WHERE ${whereClause}
        ORDER BY ${orderByColumn} ${direction}
      `;

      const [directRows] = await connection.query(directQuery, queryParams);
      allRows.push(...directRows);
    }

    // 엑셀 컬럼 정의
    const columns = [
      { header: "구분", key: "type", width: 10 },
      { header: "입찰ID", key: "bid_id", width: 10 },
      { header: "상태", key: "status", width: 12 },
      { header: "유저ID", key: "user_login", width: 15 },
      { header: "회사명", key: "company_name", width: 20 },
      { header: "상품ID", key: "item_id", width: 15 },
      { header: "제목", key: "title", width: 40 },
      { header: "브랜드", key: "brand", width: 15 },
      { header: "카테고리", key: "category", width: 12 },
      { header: "등급", key: "rank", width: 10 },
      { header: "출품사", key: "auc_num", width: 10 },
      { header: "예정일시", key: "scheduled_date", width: 20 },
      { header: "원시작가(¥)", key: "starting_price", width: 15 },
      { header: "1차입찰가(¥)", key: "first_price", width: 15 },
      { header: "2차제안가(¥)", key: "second_price", width: 15 },
      { header: "최종입찰가(¥)", key: "final_price", width: 15 },
      { header: "낙찰금액(¥)", key: "winning_price", width: 15 },
      { header: "관부가세포함(₩)", key: "krw_total", width: 18 },
      { header: "감정서ID", key: "appr_id", width: 12 },
      { header: "수선신청일", key: "repair_requested_at", width: 20 },
      { header: "수선비용(₩)", key: "repair_fee", width: 15 },
      { header: "플랫폼반영", key: "submitted_to_platform", width: 12 },
      { header: "생성일", key: "created_at", width: 20 },
      { header: "수정일", key: "updated_at", width: 20 },
      { header: "완료일", key: "completed_at", width: 20 },
      { header: "이미지", key: "image", width: 15 },
    ];

    const exchangeRateByDate = new Map();

    async function resolveExchangeRate(row) {
      const settlementRate = Number(row.settlement_exchange_rate);
      if (settlementRate > 0) return settlementRate;

      const basisDate = row.original_scheduled_date || row.scheduled_date;
      if (!basisDate) return defaultExchangeRate;

      const parsedDate = new Date(basisDate);
      if (Number.isNaN(parsedDate.getTime())) return defaultExchangeRate;

      const dateKey = parsedDate.toISOString().slice(0, 10);
      if (exchangeRateByDate.has(dateKey)) {
        return exchangeRateByDate.get(dateKey);
      }

      try {
        const datedRate = await getExchangeRate(parsedDate);
        exchangeRateByDate.set(dateKey, datedRate);
        return datedRate;
      } catch (error) {
        console.error("날짜 기반 환율 조회 오류:", error);
        exchangeRateByDate.set(dateKey, defaultExchangeRate);
        return defaultExchangeRate;
      }
    }

    // 데이터 행 변환
    const rows = [];
    for (const row of allRows) {
      const effectiveExchangeRate = await resolveExchangeRate(row);

      // 관부가세 포함 가격 계산
      let krw_total = "";
      const priceToUse = row.winning_price || row.final_price || 0;
      if (priceToUse && row.auc_num && row.category) {
        try {
          krw_total = calculateTotalPrice(
            priceToUse,
            row.auc_num,
            row.category,
            effectiveExchangeRate,
          );
        } catch (error) {
          console.error("관부가세 계산 오류:", error);
        }
      }

      rows.push({
        type: row.type === "live" ? "현장" : "직접",
        bid_id: row.id,
        status: getStatusText(row.status, row.type),
        user_login: row.login_id || "",
        company_name: row.company_name || "",
        item_id: row.item_id || "",
        title: row.original_title || row.title || "",
        brand: row.brand || "",
        category: row.category || "",
        rank: row.rank || "",
        auc_num: row.auc_num || "",
        scheduled_date: formatDateForExcel(
          row.original_scheduled_date || row.scheduled_date,
        ),
        starting_price: formatNumberForExcel(row.starting_price),
        first_price: formatNumberForExcel(row.first_price),
        second_price: formatNumberForExcel(row.second_price),
        final_price: formatNumberForExcel(row.final_price),
        winning_price: formatNumberForExcel(row.winning_price),
        krw_total: formatNumberForExcel(krw_total),
        appr_id: row.appr_id || "",
        repair_requested_at: formatDateForExcel(row.repair_requested_at),
        repair_fee: formatNumberForExcel(row.repair_fee),
        submitted_to_platform: row.submitted_to_platform ? "Y" : "N",
        created_at: formatDateForExcel(row.created_at),
        updated_at: formatDateForExcel(row.updated_at),
        completed_at: formatDateForExcel(row.completed_at),
        image: row.image || "",
      });
    }

    // 워크북 생성
    const workbook = await createWorkbook({
      sheetName: "입찰 항목",
      columns,
      rows,
      imageColumns: ["image"],
      imageWidth: 100,
      imageHeight: 100,
      maxConcurrency: 5,
    });

    // 파일명 생성 (날짜 포함)
    const now = new Date();
    const dateStr = now
      .toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })
      .replace(/\\. /g, "-")
      .replace(/\\./g, "")
      .replace(/:/g, "")
      .replace(/ /g, "_");
    const filename = `입찰항목_${dateStr}.xlsx`;

    return { workbook, filename };
  } finally {
    connection.release();
  }
}

module.exports = {
  buildBidsExport,
};
