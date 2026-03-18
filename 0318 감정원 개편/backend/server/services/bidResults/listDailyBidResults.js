function classifyBidStatus(bid) {
  const status = String(bid?.status || "").toLowerCase();

  if (status === "completed" || status === "success") return "success";
  if (
    status === "cancelled" ||
    status === "canceled" ||
    status === "failed" ||
    status === "lost"
  ) {
    return "failed";
  }

  return "pending";
}

async function listDailyBidResults({
  query,
  userId,
  isAdminUserRole,
  pool,
  calculateTotalPrice,
  calculateFee,
  getExchangeRate,
}) {
  const {
    dateRange = 30,
    page = 1,
    limit = 7,
    sortBy = "date",
    sortOrder = "desc",
    status,
    search,
  } = query;

  const connection = await pool.getConnection();

  try {
    // 날짜 범위 계산
    const dateLimit = new Date();
    dateLimit.setDate(dateLimit.getDate() - parseInt(dateRange));
    const fromDate = dateLimit.toISOString().split("T")[0];

    // 검색 조건 (SQL WHERE 절 일부)
    let searchConditionForDates = "";
    let searchConditionForItems = "";
    let searchParams = [];

    if (search && search.trim()) {
      const keyword = `%${search.trim()}%`;
      searchConditionForDates = `
        AND (
          bids.title LIKE ? OR 
          bids.brand LIKE ? OR 
          bids.category LIKE ? OR 
          bids.additional_info LIKE ? OR
          bids.item_id LIKE ? OR
          bids.original_title LIKE ?
        )
      `;
      searchConditionForItems = `
        AND (
          i.title LIKE ? OR
          i.brand LIKE ? OR
          i.category LIKE ? OR
          i.additional_info LIKE ? OR
          i.item_id LIKE ? OR
          i.original_title LIKE ?
        )
      `;
      // 날짜 쿼리용 파라미터 (6개)
      searchParams = [keyword, keyword, keyword, keyword, keyword, keyword];
    }

    // ✅ 1단계: 모든 입찰이 있는 날짜 조회
    let dateQuery;
    let dateParams;

    if (isAdminUserRole) {
      // 관리자: 모든 사용자의 날짜
      dateQuery = `
        SELECT DISTINCT bid_date
        FROM (
          SELECT DATE(i.scheduled_date) as bid_date, i.title, i.brand, i.category, i.additional_info, i.item_id, i.original_title
          FROM live_bids l
          JOIN crawled_items i ON l.item_id = i.item_id
          UNION
          SELECT DATE(i.scheduled_date) as bid_date, i.title, i.brand, i.category, i.additional_info, i.item_id, i.original_title
          FROM direct_bids d
          JOIN crawled_items i ON d.item_id = i.item_id
          UNION
          SELECT DATE(p.completed_at) as bid_date, i.title, i.brand, i.category, i.additional_info, i.item_id, i.original_title
          FROM instant_purchases p
          LEFT JOIN crawled_items i ON p.item_id = i.item_id
        ) as bids
        WHERE bid_date >= ? ${searchConditionForDates}
        ORDER BY bid_date ${sortOrder.toUpperCase()}
      `;
      dateParams = [fromDate, ...searchParams];
    } else {
      // 일반 사용자: 해당 사용자의 날짜만
      dateQuery = `
        SELECT DISTINCT bid_date
        FROM (
          SELECT DATE(i.scheduled_date) as bid_date, i.title, i.brand, i.category, i.additional_info, i.item_id, i.original_title
          FROM live_bids l
          JOIN crawled_items i ON l.item_id = i.item_id
          WHERE l.user_id = ?
          UNION
          SELECT DATE(i.scheduled_date) as bid_date, i.title, i.brand, i.category, i.additional_info, i.item_id, i.original_title
          FROM direct_bids d
          JOIN crawled_items i ON d.item_id = i.item_id
          WHERE d.user_id = ?
          UNION
          SELECT DATE(p.completed_at) as bid_date, i.title, i.brand, i.category, i.additional_info, i.item_id, i.original_title
          FROM instant_purchases p
          LEFT JOIN crawled_items i ON p.item_id = i.item_id
          WHERE p.user_id = ?
        ) as bids
        WHERE bid_date >= ? ${searchConditionForDates}
        ORDER BY bid_date ${sortOrder.toUpperCase()}
      `;
      dateParams = [userId, userId, userId, fromDate, ...searchParams];
    }

    const [allDates] = await connection.query(dateQuery, dateParams);

    const totalDates = allDates.length;

    // 페이지네이션 적용
    const offset = (page - 1) * limit;
    const paginatedDates = allDates.slice(offset, offset + parseInt(limit));

    console.log(
      `총 ${totalDates}개 날짜 중 ${paginatedDates.length}개 날짜 조회`,
    );

    // ✅ 2단계: 각 날짜별 데이터 수집
    const dailyResults = [];

    for (const dateRow of paginatedDates) {
      const targetDate = dateRow.bid_date;

      // ✅ 정산 정보 조회
      let settlementQuery;
      let settlementParams;

      if (isAdminUserRole) {
        settlementQuery = `
          SELECT * FROM daily_settlements 
          WHERE settlement_date = ?
        `;
        settlementParams = [targetDate];
      } else {
        settlementQuery = `
          SELECT * FROM daily_settlements 
          WHERE user_id = ? AND settlement_date = ?
        `;
        settlementParams = [userId, targetDate];
      }

      const [settlements] = await connection.query(
        settlementQuery,
        settlementParams,
      );

      let settlementInfo = null;
      const settlementByUserId = new Map();
      if (settlements.length > 0) {
        if (isAdminUserRole) {
          settlements.forEach((row) => {
            settlementByUserId.set(Number(row.user_id), row);
          });
        } else {
          settlementInfo = settlements[0];
        }
      }

      // ✅ 해당 날짜의 모든 입찰 조회 - live_bids
      let liveBidsQuery;
      let liveBidsParams;

      if (isAdminUserRole) {
        liveBidsQuery = `
          SELECT 
            l.id, 'live' as type, l.status, l.user_id,
            l.first_price, l.second_price, l.final_price, l.winning_price, 
            l.appr_id, l.repair_requested_at, l.repair_fee, l.created_at, l.updated_at, l.completed_at,
            rc.id AS repair_case_id,
            rc.case_state AS repair_case_state,
            rc.decision_type AS repair_decision_type,
            rc.vendor_name AS repair_vendor_name,
            rc.repair_note AS repair_note,
            rc.repair_amount AS repair_amount,
            rc.repair_eta AS repair_eta,
            rc.proposal_text AS repair_proposal_text,
            rc.proposed_at AS repair_proposed_at,
            rc.repair_requested AS repair_requested,
            i.item_id, i.original_title, i.title, i.brand, i.category, i.image, i.additional_images,
            i.scheduled_date, i.auc_num, i.rank, i.starting_price
          FROM live_bids l
          JOIN crawled_items i ON l.item_id = i.item_id
          LEFT JOIN wms_items wi
            ON wi.source_bid_type = 'live' AND wi.source_bid_id = l.id
          LEFT JOIN wms_repair_cases rc
            ON rc.item_id = wi.id
          WHERE DATE(i.scheduled_date) = ? ${searchConditionForItems}
        `;
        liveBidsParams = [targetDate, ...searchParams];
      } else {
        liveBidsQuery = `
          SELECT 
            l.id, 'live' as type, l.status, l.user_id,
            l.first_price, l.second_price, l.final_price, l.winning_price, 
            l.appr_id, l.repair_requested_at, l.repair_fee, l.created_at, l.updated_at, l.completed_at,
            rc.id AS repair_case_id,
            rc.case_state AS repair_case_state,
            rc.decision_type AS repair_decision_type,
            rc.vendor_name AS repair_vendor_name,
            rc.repair_note AS repair_note,
            rc.repair_amount AS repair_amount,
            rc.repair_eta AS repair_eta,
            rc.proposal_text AS repair_proposal_text,
            rc.proposed_at AS repair_proposed_at,
            rc.repair_requested AS repair_requested,
            i.item_id, i.original_title, i.title, i.brand, i.category, i.image, i.additional_images,
            i.scheduled_date, i.auc_num, i.rank, i.starting_price
          FROM live_bids l
          JOIN crawled_items i ON l.item_id = i.item_id
          LEFT JOIN wms_items wi
            ON wi.source_bid_type = 'live' AND wi.source_bid_id = l.id
          LEFT JOIN wms_repair_cases rc
            ON rc.item_id = wi.id
          WHERE l.user_id = ? AND DATE(i.scheduled_date) = ? ${searchConditionForItems}
        `;
        liveBidsParams = [userId, targetDate, ...searchParams];
      }

      const [liveBids] = await connection.query(liveBidsQuery, liveBidsParams);

      // ✅ 해당 날짜의 모든 입찰 조회 - direct_bids
      let directBidsQuery;
      let directBidsParams;

      if (isAdminUserRole) {
        directBidsQuery = `
          SELECT 
            d.id, 'direct' as type, d.status, d.user_id,
            d.current_price as final_price, d.winning_price, 
            d.appr_id, d.repair_requested_at, d.repair_fee, d.created_at, d.updated_at, d.completed_at,
            rc.id AS repair_case_id,
            rc.case_state AS repair_case_state,
            rc.decision_type AS repair_decision_type,
            rc.vendor_name AS repair_vendor_name,
            rc.repair_note AS repair_note,
            rc.repair_amount AS repair_amount,
            rc.repair_eta AS repair_eta,
            rc.proposal_text AS repair_proposal_text,
            rc.proposed_at AS repair_proposed_at,
            rc.repair_requested AS repair_requested,
            i.item_id, i.original_title, i.title, i.brand, i.category, i.image, i.additional_images,
            i.scheduled_date, i.auc_num, i.rank, i.starting_price
          FROM direct_bids d
          JOIN crawled_items i ON d.item_id = i.item_id
          LEFT JOIN wms_items wi
            ON wi.source_bid_type = 'direct' AND wi.source_bid_id = d.id
          LEFT JOIN wms_repair_cases rc
            ON rc.item_id = wi.id
          WHERE DATE(i.scheduled_date) = ? ${searchConditionForItems}
        `;
        directBidsParams = [targetDate, ...searchParams];
      } else {
        directBidsQuery = `
          SELECT 
            d.id, 'direct' as type, d.status, d.user_id,
            d.current_price as final_price, d.winning_price, 
            d.appr_id, d.repair_requested_at, d.repair_fee, d.created_at, d.updated_at, d.completed_at,
            rc.id AS repair_case_id,
            rc.case_state AS repair_case_state,
            rc.decision_type AS repair_decision_type,
            rc.vendor_name AS repair_vendor_name,
            rc.repair_note AS repair_note,
            rc.repair_amount AS repair_amount,
            rc.repair_eta AS repair_eta,
            rc.proposal_text AS repair_proposal_text,
            rc.proposed_at AS repair_proposed_at,
            rc.repair_requested AS repair_requested,
            i.item_id, i.original_title, i.title, i.brand, i.category, i.image, i.additional_images,
            i.scheduled_date, i.auc_num, i.rank, i.starting_price
          FROM direct_bids d
          JOIN crawled_items i ON d.item_id = i.item_id
          LEFT JOIN wms_items wi
            ON wi.source_bid_type = 'direct' AND wi.source_bid_id = d.id
          LEFT JOIN wms_repair_cases rc
            ON rc.item_id = wi.id
          WHERE d.user_id = ? AND DATE(i.scheduled_date) = ? ${searchConditionForItems}
        `;
        directBidsParams = [userId, targetDate, ...searchParams];
      }

      const [directBids] = await connection.query(
        directBidsQuery,
        directBidsParams,
      );

      // ✅ 해당 날짜의 모든 입찰 조회 - instant_purchases
      let instantPurchasesQuery;
      let instantPurchasesParams;

      if (isAdminUserRole) {
        instantPurchasesQuery = `
          SELECT
            p.id, 'instant' as type, p.status, p.user_id,
            p.purchase_price as final_price, p.purchase_price as winning_price,
            p.appr_id, p.repair_requested_at, p.repair_fee, p.created_at, p.updated_at, p.completed_at,
            rc.id AS repair_case_id,
            rc.case_state AS repair_case_state,
            rc.decision_type AS repair_decision_type,
            rc.vendor_name AS repair_vendor_name,
            rc.repair_note AS repair_note,
            rc.repair_amount AS repair_amount,
            rc.repair_eta AS repair_eta,
            rc.proposal_text AS repair_proposal_text,
            rc.proposed_at AS repair_proposed_at,
            rc.repair_requested AS repair_requested,
            i.item_id, i.original_title, i.title, i.brand, i.category, i.image, i.additional_images,
            i.scheduled_date, i.auc_num, i.rank, i.starting_price
          FROM instant_purchases p
          LEFT JOIN wms_items wi
            ON wi.source_bid_type = 'instant' AND wi.source_bid_id = p.id
          LEFT JOIN wms_repair_cases rc
            ON rc.item_id = wi.id
          LEFT JOIN crawled_items i ON p.item_id = i.item_id
          WHERE DATE(p.completed_at) = ? ${searchConditionForItems}
        `;
        instantPurchasesParams = [targetDate, ...searchParams];
      } else {
        instantPurchasesQuery = `
          SELECT
            p.id, 'instant' as type, p.status, p.user_id,
            p.purchase_price as final_price, p.purchase_price as winning_price,
            p.appr_id, p.repair_requested_at, p.repair_fee, p.created_at, p.updated_at, p.completed_at,
            rc.id AS repair_case_id,
            rc.case_state AS repair_case_state,
            rc.decision_type AS repair_decision_type,
            rc.vendor_name AS repair_vendor_name,
            rc.repair_note AS repair_note,
            rc.repair_amount AS repair_amount,
            rc.repair_eta AS repair_eta,
            rc.proposal_text AS repair_proposal_text,
            rc.proposed_at AS repair_proposed_at,
            rc.repair_requested AS repair_requested,
            i.item_id, i.original_title, i.title, i.brand, i.category, i.image, i.additional_images,
            i.scheduled_date, i.auc_num, i.rank, i.starting_price
          FROM instant_purchases p
          LEFT JOIN wms_items wi
            ON wi.source_bid_type = 'instant' AND wi.source_bid_id = p.id
          LEFT JOIN wms_repair_cases rc
            ON rc.item_id = wi.id
          LEFT JOIN crawled_items i ON p.item_id = i.item_id
          WHERE p.user_id = ? AND DATE(p.completed_at) = ? ${searchConditionForItems}
        `;
        instantPurchasesParams = [userId, targetDate, ...searchParams];
      }

      const [instantPurchases] = await connection.query(
        instantPurchasesQuery,
        instantPurchasesParams,
      );

      const allItems = [...liveBids, ...directBids, ...instantPurchases];

      if (allItems.length === 0) {
        continue; // 이 날짜는 건너뜀
      }

      // 환율 결정
      const settlementDate = new Date(targetDate);
      const defaultExchangeRate = await getExchangeRate(
        Number.isNaN(settlementDate.getTime()) ? undefined : settlementDate,
      );

      // ✅ 상태별 분류 및 관부가세 계산
      const successItems = [];
      const failedItems = [];
      const pendingItems = [];

      let totalJapanesePrice = 0;
      let totalKoreanPrice = 0;
      let appraisalCount = 0;

      allItems.forEach((item) => {
        const bid_status = classifyBidStatus(item);

        // 관부가세 포함 가격 계산
        let koreanPrice = 0;
        if (bid_status === "success" || bid_status === "failed") {
          const price = parseInt(item.winning_price) || 0;
          if (price > 0 && item.auc_num && item.category) {
            try {
              const itemSettlement = isAdminUserRole
                ? settlementByUserId.get(Number(item.user_id))
                : settlementInfo;
              const itemExchangeRate =
                itemSettlement?.exchange_rate || defaultExchangeRate;
              koreanPrice = calculateTotalPrice(
                price,
                item.auc_num,
                item.category,
                itemExchangeRate,
              );
            } catch (error) {
              console.error("관부가세 계산 오류:", error);
              koreanPrice = 0;
            }
          }

          // 성공한 아이템만 집계
          if (bid_status === "success") {
            totalJapanesePrice += price;
            totalKoreanPrice += koreanPrice;
            if (item.appr_id) {
              appraisalCount++;
            }
          }
        }

        const itemData = {
          ...item,
          koreanPrice,
          finalPrice: item.final_price,
          winningPrice: item.winning_price,
          repairCase: item.repair_case_id
            ? {
                id: Number(item.repair_case_id),
                caseState: item.repair_case_state || null,
                decisionType: item.repair_decision_type || null,
                vendorName: item.repair_vendor_name || null,
                repairNote: item.repair_note || null,
                repairAmount: Number(item.repair_amount || 0),
                repairEta: item.repair_eta || null,
                proposalText: item.repair_proposal_text || null,
                proposedAt: item.repair_proposed_at || null,
                repairRequested: Number(item.repair_requested || 0) === 1,
                paymentStatus: String(
                  isAdminUserRole
                    ? settlementByUserId.get(Number(item.user_id))?.payment_status || ""
                    : settlementInfo?.payment_status || "",
                ).toLowerCase(),
              }
            : null,
          item: {
            item_id: item.item_id,
            original_title: item.original_title,
            title: item.title,
            brand: item.brand,
            category: item.category,
            image: item.image,
            additional_images: item.additional_images,
            scheduled_date: item.scheduled_date,
            auc_num: item.auc_num,
            rank: item.rank,
            starting_price: item.starting_price,
          },
        };

        if (bid_status === "success") {
          successItems.push(itemData);
        } else if (bid_status === "failed") {
          failedItems.push(itemData);
        } else {
          pendingItems.push(itemData);
        }
      });

      // ✅ 수수료 계산 (성공 아이템이 있을 때만)
      let feeAmount = 0;
      let vatAmount = 0;
      let appraisalFee = 0;
      let appraisalVat = 0;
      let repairFee = 0;
      let repairVat = 0;
      let grandTotal = 0;

      if (!isAdminUserRole && settlementInfo) {
        // 정산 정보가 있으면 사용
        feeAmount = settlementInfo.fee_amount;
        vatAmount = settlementInfo.vat_amount;
        appraisalFee = settlementInfo.appraisal_fee;
        appraisalVat = settlementInfo.appraisal_vat;
        repairFee = Number(settlementInfo.repair_fee || 0);
        repairVat = Number(settlementInfo.repair_vat || 0);
        grandTotal = settlementInfo.final_amount;
      } else if (successItems.length > 0) {
        // ✅ 사용자 수수료율 조회 (일반 사용자만)
        let userCommissionRate = null;
        if (!isAdminUserRole) {
          const [userRows] = await connection.query(
            "SELECT commission_rate FROM users WHERE id = ?",
            [userId],
          );
          if (userRows.length > 0) {
            userCommissionRate = userRows[0].commission_rate;
          }
        }

        feeAmount = Math.max(
          calculateFee(totalKoreanPrice, userCommissionRate),
          10000,
        );
        vatAmount = Math.round((feeAmount / 1.1) * 0.1);
        appraisalFee = appraisalCount * 16500;
        appraisalVat = Math.round(appraisalFee / 11);
        repairFee = allItems.reduce((sum, row) => {
          const isCompletedSuccess = classifyBidStatus(row) === "success";
          const repairState = String(row.repair_case_state || "").toUpperCase();
          const isChargeableRepairState = ["PROPOSED", "ACCEPTED", "DONE"].includes(
            repairState,
          );
          if (
            !isCompletedSuccess ||
            Number(row.repair_requested || 0) !== 1 ||
            !isChargeableRepairState
          ) {
            return sum;
          }
          return sum + (Number(row.repair_amount) || 0);
        }, 0);
        repairVat = repairFee > 0 ? Math.round(repairFee / 11) : 0;
        grandTotal = totalKoreanPrice + feeAmount + appraisalFee + repairFee;
      }

      const effectiveTotalKoreanPrice =
        !isAdminUserRole && settlementInfo
          ? Number(settlementInfo.total_amount || 0)
          : totalKoreanPrice;

      dailyResults.push({
        date: targetDate,
        successItems,
        failedItems,
        pendingItems,
        itemCount: successItems.length,
        totalItemCount: allItems.length,
        totalJapanesePrice,
        totalKoreanPrice: effectiveTotalKoreanPrice,
        feeAmount,
        vatAmount,
        appraisalFee,
        appraisalVat,
        repairFee,
        repairVat,
        appraisalCount,
        grandTotal,
        exchangeRate: settlementInfo?.exchange_rate || defaultExchangeRate,
        settlementId: settlementInfo?.id || null,
        paymentStatus: settlementInfo?.payment_status || null,
        completedAmount: settlementInfo?.completed_amount || 0,
      });
    }

    // ✅ 관리자용 총 통계 (전체 기간)
    let totalStats = null;
    if (isAdminUserRole) {
      const [statsResult] = await connection.query(
        `SELECT 
          SUM(item_count) as itemCount,
          SUM(total_amount) as koreanAmount,
          SUM(fee_amount) as feeAmount,
          SUM(vat_amount) as vatAmount,
          SUM(appraisal_fee) as appraisalFee,
          SUM(appraisal_vat) as appraisalVat,
          SUM(final_amount) as grandTotalAmount
         FROM daily_settlements
         WHERE settlement_date >= ?`,
        [fromDate],
      );

      totalStats = statsResult[0];
    }

    return {
      dailyResults,
      totalStats,
      pagination: {
        currentPage: parseInt(page),
        totalPages: Math.ceil(totalDates / limit),
        totalItems: totalDates,
      },
    };
  } finally {
    connection.release();
  }
}

module.exports = {
  listDailyBidResults,
};
