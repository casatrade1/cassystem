async function listDataItems({
  query,
  userId,
  pool,
  esManager,
  processItem,
  getPLimit,
}) {
  const {
    page = 1,
    limit = 20,
    brands,
    categories,
    scheduledDates,
    favoriteNumbers,
    aucNums,
    search,
    ranks,
    auctionTypes,
    withDetails = "false",
    bidsOnly = "false",
    sortBy = "scheduled_date",
    sortOrder = "asc",
    excludeExpired = "true",
    minRecommend = 0,
  } = query;

  const offset = (page - 1) * limit;

  // 2. 사용자 입찰 데이터 조회 (통합 쿼리)
  let bidData = [];
  let userBidItemIds = [];

  if (userId) {
    const [userLiveBids] = await pool.query(
      `
        SELECT 'live' as bid_type, item_id, first_price, second_price, final_price, status, id
        FROM live_bids WHERE user_id = ?
      `,
      [userId],
    );

    const [userDirectBids] = await pool.query(
      `
        SELECT 'direct' as bid_type, item_id, current_price, status, id
        FROM direct_bids WHERE user_id = ?
      `,
      [userId],
    );

    bidData = [...userLiveBids, ...userDirectBids];
    if (bidsOnly === "true") {
      userBidItemIds = bidData.map((bid) => bid.item_id);
    }
  }

  // 3. 쿼리 구성 시작
  let baseQuery = "SELECT ci.* FROM crawled_items ci";
  const joins = [];
  const conditions = ["ci.is_enabled = 1", "ci.auc_num != 3"]; // 기본 조건: 활성화된 아이템만
  const queryParams = [];

  if (!userId) {
    conditions.push("ci.auc_num != 1"); // 비로그인 시 1번 경매 제외
    conditions.push("ci.auc_num != 2"); // 비로그인 시 2번 경매 제외
  }

  // 관리자 계정이 최종입찰한 live 상품은 본인 외 사용자에게 노출하지 않음
  // 상관 서브쿼리(NOT EXISTS) 대신 파생 테이블 JOIN으로 성능 최적화
  if (userId) {
    joins.push(`
      LEFT JOIN (
        SELECT DISTINCT lb.item_id
        FROM live_bids lb
        JOIN users au ON au.id = lb.user_id
        LEFT JOIN admin_panel_permissions app ON app.user_id = au.id
        WHERE lb.status = 'final'
          AND lb.user_id <> ?
          AND (
            LOWER(COALESCE(au.role, '')) LIKE '%admin%'
            OR LOWER(COALESCE(au.login_id, '')) = 'admin'
            OR app.user_id IS NOT NULL
          )
      ) admin_final_locked ON admin_final_locked.item_id = ci.item_id
    `);
    queryParams.push(userId);
  } else {
    joins.push(`
      LEFT JOIN (
        SELECT DISTINCT lb.item_id
        FROM live_bids lb
        JOIN users au ON au.id = lb.user_id
        LEFT JOIN admin_panel_permissions app ON app.user_id = au.id
        WHERE lb.status = 'final'
          AND (
            LOWER(COALESCE(au.role, '')) LIKE '%admin%'
            OR LOWER(COALESCE(au.login_id, '')) = 'admin'
            OR app.user_id IS NOT NULL
          )
      ) admin_final_locked ON admin_final_locked.item_id = ci.item_id
    `);
  }
  conditions.push("admin_final_locked.item_id IS NULL");

  // 관리자 계정이 입찰한 direct 상품은 본인 외 사용자에게 노출하지 않음
  // (direct는 단일 단계 입찰이므로 active 상태 기준으로 잠금)
  if (userId) {
    joins.push(`
      LEFT JOIN (
        SELECT DISTINCT db.item_id
        FROM direct_bids db
        JOIN users au ON au.id = db.user_id
        LEFT JOIN admin_panel_permissions app ON app.user_id = au.id
        WHERE db.status = 'active'
          AND db.user_id <> ?
          AND (
            LOWER(COALESCE(au.role, '')) LIKE '%admin%'
            OR LOWER(COALESCE(au.login_id, '')) = 'admin'
            OR app.user_id IS NOT NULL
          )
      ) admin_direct_locked ON admin_direct_locked.item_id = ci.item_id
    `);
    queryParams.push(userId);
  } else {
    joins.push(`
      LEFT JOIN (
        SELECT DISTINCT db.item_id
        FROM direct_bids db
        JOIN users au ON au.id = db.user_id
        LEFT JOIN admin_panel_permissions app ON app.user_id = au.id
        WHERE db.status = 'active'
          AND (
            LOWER(COALESCE(au.role, '')) LIKE '%admin%'
            OR LOWER(COALESCE(au.login_id, '')) = 'admin'
            OR app.user_id IS NOT NULL
          )
      ) admin_direct_locked ON admin_direct_locked.item_id = ci.item_id
    `);
  }
  conditions.push("admin_direct_locked.item_id IS NULL");

  // 4. 추천 점수 필터
  if (minRecommend && parseInt(minRecommend) > 0) {
    conditions.push("ci.recommend >= ?");
    queryParams.push(parseInt(minRecommend));
  }

  // 5. 즐겨찾기 필터
  if (favoriteNumbers && userId) {
    const favoriteNumbersList = favoriteNumbers.split(",").map(Number);
    if (favoriteNumbersList.length > 0) {
      conditions.push(
        `ci.item_id IN (SELECT DISTINCT item_id FROM wishlists WHERE user_id = ? AND favorite_number IN (${favoriteNumbersList
          .map(() => "?")
          .join(",")}))`,
      );
      queryParams.push(userId, ...favoriteNumbersList);
    }
  }

  // 6. 기본 조건들
  if (excludeExpired === "true") {
    conditions.push("ci.is_expired = 0");
  }

  // 입찰한 아이템만 보기
  if (bidsOnly === "true" && userId) {
    if (userBidItemIds.length > 0) {
      conditions.push(
        `ci.item_id IN (${userBidItemIds.map(() => "?").join(",")})`,
      );
      queryParams.push(...userBidItemIds);
    } else {
      return {
        data: [],
        wishlist: [],
        page: parseInt(page),
        limit: parseInt(limit),
        totalItems: 0,
        totalPages: 0,
      };
    }
  }

  // 7. 검색 조건 - Elasticsearch 사용
  if (search && search.trim()) {
    // ES가 활성화되어 있으면 ES 사용, 아니면 LIKE 사용
    if (esManager.isHealthy()) {
      try {
        // Elasticsearch로 검색
        const filters = {};

        // 기존 필터들을 ES 필터로 변환
        if (brands) filters.brand = brands.split(",");
        if (categories) filters.category = categories.split(",");
        if (aucNums) filters.auc_num = aucNums.split(",");

        const itemIds = await esManager.search(
          "crawled_items",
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
          conditions.push(`ci.item_id IN (${itemIds.map(() => "?").join(",")})`);
          queryParams.push(...itemIds);
        } else {
          return {
            data: [],
            wishlist: [],
            page: parseInt(page),
            limit: parseInt(limit),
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
        const searchConditions = searchTerms
          .map(() => "ci.title LIKE ?")
          .join(" AND ");
        conditions.push(`(${searchConditions})`);
        searchTerms.forEach((term) => {
          queryParams.push(`%${term}%`);
        });
      }
    } else {
      // ES 비활성화 시 LIKE 검색 사용
      const searchTerms = search.trim().split(/\s+/);
      const searchConditions = searchTerms
        .map(() => "ci.title LIKE ?")
        .join(" AND ");
      conditions.push(`(${searchConditions})`);
      searchTerms.forEach((term) => {
        queryParams.push(`%${term}%`);
      });
    }
  }

  // 8. 사용자 선택 필터들 (검색 여부와 무관하게 적용)
  if (brands) {
    const brandList = brands.split(",");
    conditions.push(`ci.brand IN (${brandList.map(() => "?").join(",")})`);
    queryParams.push(...brandList);
  }

  if (categories) {
    const categoryList = categories.split(",");
    conditions.push(`ci.category IN (${categoryList.map(() => "?").join(",")})`);
    queryParams.push(...categoryList);
  }

  if (scheduledDates) {
    const dateList = scheduledDates.split(",");
    const dateConds = [];
    dateList.forEach((date) => {
      if (date === "null") {
        dateConds.push("ci.scheduled_date IS NULL");
      } else {
        dateConds.push(`DATE(ci.scheduled_date) = ?`);
        queryParams.push(date);
      }
    });
    conditions.push(`(${dateConds.join(" OR ")})`);
  }

  if (ranks) {
    const rankList = ranks.split(",");
    conditions.push(`ci.rank IN (${rankList.map(() => "?").join(",")})`);
    queryParams.push(...rankList);
  }

  if (auctionTypes) {
    const auctionTypeList = auctionTypes.split(",");
    conditions.push(
      `ci.bid_type IN (${auctionTypeList.map(() => "?").join(",")})`,
    );
    queryParams.push(...auctionTypeList);
  }

  if (aucNums) {
    const aucNumList = aucNums.split(",");
    conditions.push(`ci.auc_num IN (${aucNumList.map(() => "?").join(",")})`);
    queryParams.push(...aucNumList);
  }

  // 9. 최종 쿼리 조립
  let finalQuery = baseQuery;

  if (joins.length > 0) {
    finalQuery += " " + joins.join(" ");
  }

  if (conditions.length > 0) {
    finalQuery += " WHERE " + conditions.join(" AND ");
  }

  // 10. 정렬 (추천 점수 포함)
  let orderByClause;
  switch (sortBy) {
    case "recommend":
      orderByClause = "ci.recommend";
      break;
    case "title":
      orderByClause = "ci.title";
      break;
    case "rank":
      // MariaDB 호환 FIELD 사용
      orderByClause =
        "FIELD(ci.rank, 'N', 'S', 'A', 'AB', 'B', 'BC', 'C', 'D', 'E', 'F')";
      break;
    case "scheduled_date":
      orderByClause = "ci.scheduled_date";
      break;
    case "starting_price":
      // MariaDB 호환 숫자 변환
      orderByClause = "ci.starting_price + 0";
      break;
    case "brand":
      orderByClause = "ci.brand";
      break;
    default:
      orderByClause = "ci.scheduled_date";
  }

  const sortDirection = sortOrder.toLowerCase() === "desc" ? "DESC" : "ASC";
  finalQuery += ` ORDER BY ${orderByClause} ${sortDirection}`;

  // 11. 카운트 쿼리 (LIMIT 전에)
  const countQuery = `SELECT COUNT(*) as total FROM (${finalQuery}) as subquery`;

  // 12. 페이징 추가
  finalQuery += " LIMIT ? OFFSET ?";
  queryParams.push(parseInt(limit), offset);

  // 13. 쿼리 실행
  const [items] = await pool.query(finalQuery, queryParams);
  const [countResult] = await pool.query(countQuery, queryParams.slice(0, -2));

  const totalItems = countResult[0].total;
  const totalPages = Math.ceil(totalItems / limit);

  // 14. 위시리스트 조회
  let wishlist = [];
  if (userId) {
    [wishlist] = await pool.query(
      "SELECT item_id, favorite_number FROM wishlists WHERE user_id = ?",
      [userId],
    );
  }

  // 15. 입찰 정보 매핑
  const itemBidMap = {};
  bidData.forEach((bid) => {
    if (!itemBidMap[bid.item_id]) {
      itemBidMap[bid.item_id] = {};
    }
    itemBidMap[bid.item_id][bid.bid_type] = bid;
  });

  // 16. 상세 정보 처리 (필요시)
  let finalItems = items;
  if (withDetails === "true") {
    const pLimitFn = getPLimit();
    const limit = pLimitFn(5);
    const processItemsInBatches = async (items) => {
      const promises = items.map((item) =>
        limit(() =>
          processItem(item.item_id, false, null, true, null, 2, item.auc_num),
        ),
      );
      const processedItems = await Promise.all(promises);
      return processedItems.filter((item) => item !== null);
    };
    finalItems = await processItemsInBatches(items);
  }

  // 17. 최종 응답 구성
  const itemsWithBids = finalItems.map((item) => {
    const itemBids = itemBidMap[item.item_id] || {};
    return {
      ...item,
      bids: {
        live: itemBids.live || null,
        direct: itemBids.direct || null,
      },
    };
  });

  return {
    data: itemsWithBids,
    wishlist,
    page: parseInt(page),
    limit: parseInt(limit),
    totalItems,
    totalPages,
  };
}

module.exports = {
  listDataItems,
};
