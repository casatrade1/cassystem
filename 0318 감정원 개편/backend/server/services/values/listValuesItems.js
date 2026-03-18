async function listValuesItems({
  pool,
  esManager,
  processItem,
  getPLimit,
  query,
}) {
  const {
    page = 1,
    limit = 20,
    brands,
    categories,
    scheduledDates,
    aucNums,
    search,
    ranks,
    withDetails = "false",
    sortBy = "scheduled_date",
    sortOrder = "desc",
  } = query;

  const numericPage = parseInt(page);
  const numericLimit = parseInt(limit);
  const offset = (numericPage - 1) * numericLimit;

  let sql = "SELECT * FROM values_items";
  const sqlParams = [];
  const conditions = [];

  // 검색 조건 - Elasticsearch 사용
  if (search && search.trim()) {
    // ES가 활성화되어 있으면 ES 사용, 아니면 LIKE 사용
    if (esManager.isHealthy()) {
      try {
        const filters = {};
        if (brands) filters.brand = brands.split(",");
        if (categories) filters.category = categories.split(",");
        if (aucNums) filters.auc_num = aucNums.split(",");

        const itemIds = await esManager.search(
          "values_items",
          search.trim(),
          filters,
          {
            fields: ["title^2", "brand"],
            fuzziness: "AUTO",
            operator: "and",
            size: 5000,
          },
        );

        if (itemIds.length > 0) {
          conditions.push(`item_id IN (${itemIds.map(() => "?").join(",")})`);
          sqlParams.push(...itemIds);
        } else {
          return {
            data: [],
            page: numericPage,
            limit: numericLimit,
            totalItems: 0,
            totalPages: 0,
          };
        }
      } catch (esError) {
        console.error(
          "ES search failed, using DB LIKE fallback:",
          esError.message,
        );
        const searchTerms = search.trim().split(/\s+/);
        const searchConditions = searchTerms.map(() => "title LIKE ?");
        conditions.push(`(${searchConditions.join(" AND ")})`);
        searchTerms.forEach((term) => {
          sqlParams.push(`%${term}%`);
        });
      }
    } else {
      // ES 비활성화 시 LIKE 검색 사용
      const searchTerms = search.trim().split(/\s+/);
      const searchConditions = searchTerms.map(() => "title LIKE ?");
      conditions.push(`(${searchConditions.join(" AND ")})`);
      searchTerms.forEach((term) => {
        sqlParams.push(`%${term}%`);
      });
    }
  }

  // 등급 필터 (검색 여부와 무관하게 적용)
  if (ranks) {
    const rankList = ranks.split(",");
    conditions.push(`rank IN (${rankList.map(() => "?").join(",")})`);
    sqlParams.push(...rankList);
  }

  // 브랜드 필터 (검색 여부와 무관하게 적용)
  if (brands) {
    const brandList = brands.split(",");
    if (brandList.length > 0) {
      conditions.push(`brand IN (${brandList.map(() => "?").join(",")})`);
      sqlParams.push(...brandList);
    }
  }

  // 카테고리 필터
  if (categories) {
    const categoryList = categories.split(",");
    if (categoryList.length > 0) {
      conditions.push(`category IN (${categoryList.map(() => "?").join(",")})`);
      sqlParams.push(...categoryList);
    }
  }

  // 날짜 필터 (원본과 동일)
  if (scheduledDates) {
    const dateList = scheduledDates.split(",");
    if (dateList.length > 0) {
      const dateConds = [];
      dateList.forEach((date) => {
        dateConds.push(`DATE(scheduled_date) = ?`);
        sqlParams.push(date);
      });
      if (dateConds.length > 0) {
        conditions.push(`(${dateConds.join(" OR ")})`);
      }
    }
  }

  // 경매번호 필터
  if (aucNums) {
    const aucNumList = aucNums.split(",");
    if (aucNumList.length > 0) {
      conditions.push(`auc_num IN (${aucNumList.map(() => "?").join(",")})`);
      sqlParams.push(...aucNumList);
    }
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }

  const countQuery = `SELECT COUNT(*) as total FROM (${sql}) as subquery`;

  // 정렬 (원본과 동일하지만 MariaDB 호환성 고려)
  let orderByClause = "";
  switch (sortBy) {
    case "title":
      orderByClause = "title";
      break;
    case "rank":
      // MariaDB 호환 FIELD 사용
      orderByClause =
        "FIELD(rank, 'N', 'S', 'A', 'AB', 'B', 'BC', 'C', 'D', 'E', 'F')";
      break;
    case "scheduled_date":
      orderByClause = "scheduled_date";
      break;
    case "starting_price":
    case "final_price":
      // MariaDB 호환 숫자 변환
      orderByClause = "final_price + 0";
      break;
    case "brand":
      // 브랜드
      orderByClause = "brand";
      break;
    default:
      orderByClause = "title";
  }

  const sortDirection =
    String(sortOrder).toLowerCase() === "desc" ? "DESC" : "ASC";
  sql += ` ORDER BY ${orderByClause} ${sortDirection}`;

  // scheduled_date 정렬은 인덱스(idx_sort_scheduled_id: scheduled_date ASC, item_id DESC)
  // 역방향 스캔을 활용하기 위해 보조 정렬 방향을 반대로 둔다.
  if (orderByClause !== "item_id") {
    if (orderByClause === "scheduled_date") {
      const secondaryItemIdDirection =
        sortDirection === "DESC" ? "ASC" : "DESC";
      sql += `, item_id ${secondaryItemIdDirection}`;
    } else {
      sql += ", item_id DESC";
    }
  }

  sql += " LIMIT ? OFFSET ?";
  sqlParams.push(numericLimit, offset);

  const [items] = await pool.query(sql, sqlParams);
  const [countResult] = await pool.query(countQuery, sqlParams.slice(0, -2));
  const totalItems = countResult[0].total;
  const totalPages = Math.ceil(totalItems / numericLimit);

  // 상세 정보 처리
  if (withDetails === "true") {
    const pLimit = getPLimit();
    const limiter = pLimit(3);

    const promises = items.map((item) =>
      limiter(() =>
        processItem(item.item_id, true, null, true, null, 2, item.auc_num),
      ),
    );
    const processedItems = await Promise.all(promises);
    const detailedItems = processedItems.filter((item) => item !== null);

    return {
      data: detailedItems,
      page: numericPage,
      limit: numericLimit,
      totalItems,
      totalPages,
    };
  }

  return {
    data: items,
    page: numericPage,
    limit: numericLimit,
    totalItems,
    totalPages,
  };
}

module.exports = { listValuesItems };
