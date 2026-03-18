async function buildBidResultsExport({
  query,
  pool,
  createWorkbook,
  formatNumberForExcel,
  calculateTotalPrice,
  getExchangeRate,
  getPaymentStatusText,
}) {
  const {
    fromDate = "",
    toDate = "",
    userId = "",
    status = "",
    sortBy = "date",
    sortOrder = "desc",
  } = query;

  const connection = await pool.getConnection();

  try {
    // 환율 가져오기
    const exchangeRate = await getExchangeRate();

    // 쿼리 조건 구성
    let whereConditions = ["1=1"];
    let queryParams = [];

    // 날짜 범위 필터 (빈 문자열 = 전체 날짜)
    if (fromDate) {
      whereConditions.push("ds.settlement_date >= ?");
      queryParams.push(fromDate);
    }
    if (toDate) {
      whereConditions.push("ds.settlement_date <= ?");
      queryParams.push(toDate);
    }

    // 유저 필터 (빈 문자열 = 전체 유저)
    if (userId) {
      const userIdArray = userId.split(",");
      if (userIdArray.length === 1) {
        whereConditions.push("ds.user_id = ?");
        queryParams.push(userId);
      } else {
        const placeholders = userIdArray.map(() => "?").join(",");
        whereConditions.push(`ds.user_id IN (${placeholders})`);
        queryParams.push(...userIdArray);
      }
    }

    // 정산 상태 필터 (빈 문자열 = 전체 상태)
    if (status) {
      const statusArray = status.split(",");
      if (statusArray.length === 1) {
        whereConditions.push("ds.payment_status = ?");
        queryParams.push(status);
      } else {
        const placeholders = statusArray.map(() => "?").join(",");
        whereConditions.push(`ds.payment_status IN (${placeholders})`);
        queryParams.push(...statusArray);
      }
    }

    const whereClause = whereConditions.join(" AND ");

    // 정렬 설정
    let orderByClause = "ds.settlement_date DESC";
    if (sortBy === "total_price") {
      orderByClause = `ds.final_amount ${sortOrder.toUpperCase()}`;
    } else if (sortBy === "item_count") {
      orderByClause = `ds.item_count ${sortOrder.toUpperCase()}`;
    }

    // 정산 데이터 조회
    const [settlements] = await connection.query(
      `SELECT 
         ds.id as settlement_id,
         ds.settlement_date,
         ds.user_id,
         u.login_id,
         u.company_name,
         ds.item_count,
         ds.total_amount,
         ds.fee_amount,
         ds.vat_amount,
         ds.appraisal_fee,
         ds.appraisal_vat,
         ds.final_amount,
         ds.completed_amount,
         ds.payment_status,
         ds.depositor_name,
         ds.exchange_rate
       FROM daily_settlements ds
       LEFT JOIN users u ON ds.user_id = u.id
       WHERE ${whereClause}
       ORDER BY ${orderByClause}`,
      queryParams,
    );

    // 각 정산에 대한 상세 아이템 조회
    const allRows = [];

    for (const settlement of settlements) {
      const { user_id, settlement_date } = settlement;

      // 낙찰 완료된 live_bids 조회
      const [liveBids] = await connection.query(
        `SELECT 
           lb.id,
           'live' as type,
           lb.item_id,
           lb.first_price,
           lb.second_price,
           lb.final_price,
           lb.winning_price,
           lb.status,
           lb.appr_id,
           lb.repair_fee,
           i.title,
           i.original_title,
           i.brand,
           i.category,
           i.auc_num,
           i.starting_price,
           i.image
         FROM live_bids lb
         JOIN crawled_items i ON lb.item_id = i.item_id
         WHERE lb.user_id = ? AND DATE(i.scheduled_date) = ? AND lb.status = 'completed'`,
        [user_id, settlement_date],
      );

      // 낙찰 완료된 direct_bids 조회
      const [directBids] = await connection.query(
        `SELECT 
           db.id,
           'direct' as type,
           db.item_id,
           NULL as first_price,
           NULL as second_price,
           db.current_price as final_price,
           db.winning_price,
           db.status,
           db.appr_id,
           db.repair_fee,
           i.title,
           i.original_title,
           i.brand,
           i.category,
           i.auc_num,
           i.starting_price,
           i.image
         FROM direct_bids db
         JOIN crawled_items i ON db.item_id = i.item_id
         WHERE db.user_id = ? AND DATE(i.scheduled_date) = ? AND db.status = 'completed'`,
        [user_id, settlement_date],
      );

      const items = [...liveBids, ...directBids];

      // 아이템이 없어도 정산 요약 행은 추가 (아이템별 행 구조)
      if (items.length === 0) {
        allRows.push({
          settlement_date: settlement.settlement_date,
          user_login: settlement.login_id,
          company_name: settlement.company_name,
          payment_status: getPaymentStatusText(settlement.payment_status),
          depositor_name: settlement.depositor_name || "",
          item_id: "",
          title: "",
          brand: "",
          category: "",
          auc_num: "",
          start_price: "",
          first_price: "",
          second_price: "",
          final_price: "",
          winning_price: "",
          korean_price: "",
          appr_id: "",
          repair_fee: "",
          fee_amount: formatNumberForExcel(settlement.fee_amount),
          vat_amount: formatNumberForExcel(settlement.vat_amount),
          appraisal_fee: formatNumberForExcel(settlement.appraisal_fee),
          appraisal_vat: formatNumberForExcel(settlement.appraisal_vat),
          grand_total: formatNumberForExcel(settlement.final_amount),
          completed_amount: formatNumberForExcel(settlement.completed_amount),
          remaining_amount: formatNumberForExcel(
            settlement.final_amount - settlement.completed_amount,
          ),
          image: "",
        });
      } else {
        // 각 아이템을 행으로 추가
        items.forEach((item) => {
          let koreanPrice = 0;
          const price = parseInt(item.winning_price) || 0;
          if (price > 0 && item.auc_num && item.category) {
            try {
              koreanPrice = calculateTotalPrice(
                price,
                item.auc_num,
                item.category,
                settlement.exchange_rate || exchangeRate,
              );
            } catch (error) {
              console.error("관부가세 계산 오류:", error);
            }
          }

          allRows.push({
            settlement_date: settlement.settlement_date,
            user_login: settlement.login_id,
            company_name: settlement.company_name,
            payment_status: getPaymentStatusText(settlement.payment_status),
            depositor_name: settlement.depositor_name || "",
            item_id: item.item_id || "",
            title: item.original_title || item.title || "",
            brand: item.brand || "",
            category: item.category || "",
            auc_num: item.auc_num || "",
            start_price: formatNumberForExcel(item.starting_price),
            first_price: formatNumberForExcel(item.first_price),
            second_price: formatNumberForExcel(item.second_price),
            final_price: formatNumberForExcel(item.final_price),
            winning_price: formatNumberForExcel(item.winning_price),
            korean_price: formatNumberForExcel(koreanPrice),
            appr_id: item.appr_id || "",
            repair_fee: formatNumberForExcel(item.repair_fee),
            fee_amount: formatNumberForExcel(settlement.fee_amount),
            vat_amount: formatNumberForExcel(settlement.vat_amount),
            appraisal_fee: formatNumberForExcel(settlement.appraisal_fee),
            appraisal_vat: formatNumberForExcel(settlement.appraisal_vat),
            grand_total: formatNumberForExcel(settlement.final_amount),
            completed_amount: formatNumberForExcel(settlement.completed_amount),
            remaining_amount: formatNumberForExcel(
              settlement.final_amount - settlement.completed_amount,
            ),
            image: item.image || "",
          });
        });
      }
    }

    // 엑셀 컬럼 정의
    const columns = [
      { header: "정산일", key: "settlement_date", width: 15 },
      { header: "유저ID", key: "user_login", width: 15 },
      { header: "회사명", key: "company_name", width: 20 },
      { header: "정산상태", key: "payment_status", width: 12 },
      { header: "입금자명", key: "depositor_name", width: 15 },
      { header: "상품ID", key: "item_id", width: 15 },
      { header: "제목", key: "title", width: 40 },
      { header: "브랜드", key: "brand", width: 15 },
      { header: "카테고리", key: "category", width: 12 },
      { header: "출품사", key: "auc_num", width: 10 },
      { header: "시작가(¥)", key: "start_price", width: 15 },
      { header: "1차입찰가(¥)", key: "first_price", width: 15 },
      { header: "2차제안가(¥)", key: "second_price", width: 15 },
      { header: "최종입찰가(¥)", key: "final_price", width: 15 },
      { header: "낙찰금액(¥)", key: "winning_price", width: 15 },
      { header: "관부가세포함(₩)", key: "korean_price", width: 18 },
      { header: "감정서ID", key: "appr_id", width: 12 },
      { header: "수선비용(₩)", key: "repair_fee", width: 15 },
      { header: "수수료(₩)", key: "fee_amount", width: 15 },
      { header: "VAT(₩)", key: "vat_amount", width: 15 },
      { header: "감정서수수료(₩)", key: "appraisal_fee", width: 15 },
      { header: "감정서VAT(₩)", key: "appraisal_vat", width: 15 },
      { header: "총청구액(₩)", key: "grand_total", width: 18 },
      { header: "기결제액(₩)", key: "completed_amount", width: 18 },
      { header: "미수금(₩)", key: "remaining_amount", width: 18 },
      { header: "이미지", key: "image", width: 15 },
    ];

    // 워크북 생성
    const workbook = await createWorkbook({
      sheetName: "입찰 결과",
      columns,
      rows: allRows,
      imageColumns: ["image"],
      imageWidth: 100,
      imageHeight: 100,
      maxConcurrency: 5,
    });

    // 파일명 생성
    const now = new Date();
    const dateStr = now
      .toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })
      .replace(/\\. /g, "-")
      .replace(/\\./g, "")
      .replace(/:/g, "")
      .replace(/ /g, "_");
    const filename = `입찰결과_${dateStr}.xlsx`;

    return { workbook, filename };
  } finally {
    connection.release();
  }
}

module.exports = {
  buildBidResultsExport,
};

