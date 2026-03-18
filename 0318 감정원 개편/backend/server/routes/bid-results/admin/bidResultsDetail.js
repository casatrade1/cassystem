const express = require("express");
const router = express.Router();

const {
  pool,
  isAdmin,
  getExchangeRate,
  calculateTotalPrice,
  calculateFee,
} = require("./shared");
const { logAdminActivity } = require("../../../utils/adminActivityLogger");

/**
 * GET /api/admin/bid-results/detail
 * 특정 유저/날짜의 입찰 결과 상세 조회 (낙찰 완료된 것만)
 */
router.get("/admin/bid-results/detail", isAdmin, async (req, res) => {
  const { userId, date } = req.query;

  if (!userId || !date) {
    return res.status(400).json({ message: "userId and date are required" });
  }

  const connection = await pool.getConnection();

  try {
    // 정산 정보 먼저 조회 (환율 포함)
    const [settlementRows] = await connection.query(
      `SELECT 
         id,
         final_amount as grandTotal,
         completed_amount as completedAmount,
         payment_status as paymentStatus,
         fee_amount,
         vat_amount,
         appraisal_fee,
         appraisal_vat,
         exchange_rate
       FROM daily_settlements 
       WHERE user_id = ? AND settlement_date = ?`,
      [userId, date],
    );

    const settlement = settlementRows[0] || null;
    const settlementDate = new Date(date);
    const exchangeRate = settlement
      ? settlement.exchange_rate
      : await getExchangeRate(
          Number.isNaN(settlementDate.getTime()) ? undefined : settlementDate,
        );

    // 낙찰 완료된 live_bids만 조회
    const [liveBids] = await connection.query(
      `SELECT 
         lb.id,
         'live' as type,
         lb.item_id as itemId,
         lb.first_price,
         lb.second_price,
         lb.final_price,
         lb.winning_price,
         lb.status,
         lb.appr_id,
         i.title,
         i.brand,
         i.category,
         i.auc_num,
         i.starting_price as startPrice,
         i.image
       FROM live_bids lb
       JOIN crawled_items i ON lb.item_id = i.item_id
       WHERE lb.user_id = ? AND DATE(i.scheduled_date) = ? AND lb.status = 'completed'`,
      [userId, date],
    );

    // 낙찰 완료된 direct_bids만 조회
    const [directBids] = await connection.query(
      `SELECT 
         db.id,
         'direct' as type,
         db.item_id as itemId,
         db.current_price as final_price,
         db.winning_price,
         db.status,
         db.appr_id,
         i.title,
         i.brand,
         i.category,
         i.auc_num,
         i.starting_price as startPrice,
         i.image
       FROM direct_bids db
       JOIN crawled_items i ON db.item_id = i.item_id
       WHERE db.user_id = ? AND DATE(i.scheduled_date) = ? AND db.status = 'completed'`,
      [userId, date],
    );

    const allItems = [...liveBids, ...directBids];

    // 각 아이템에 관부가세 포함 가격 계산 및 총액 집계
    let totalJapanesePrice = 0;
    let totalKoreanPrice = 0;
    let appraisalCount = 0;

    const itemsWithKoreanPrice = allItems.map((item) => {
      let koreanPrice = 0;
      const price = parseInt(item.winning_price) || 0;

      if (price > 0 && item.auc_num && item.category) {
        try {
          koreanPrice = calculateTotalPrice(
            price,
            item.auc_num,
            item.category,
            exchangeRate,
          );
        } catch (error) {
          console.error("관부가세 계산 오류:", error);
          koreanPrice = 0;
        }
      }

      // 합계 계산 (낙찰 완료 아이템만)
      totalJapanesePrice += price;
      totalKoreanPrice += koreanPrice;
      if (item.appr_id) {
        appraisalCount++;
      }

      return {
        id: item.id,
        type: item.type,
        itemId: item.itemId,
        title: item.title,
        brand: item.brand,
        category: item.category,
        image: item.image,
        final_price: item.final_price,
        winning_price: item.winning_price,
        koreanPrice,
        status: item.status,
        appr_id: item.appr_id,
        startPrice: item.startPrice,
      };
    });

    // 수수료 계산
    let feeAmount = 0;
    let vatAmount = 0;
    let appraisalFee = 0;
    let appraisalVat = 0;
    let grandTotal = 0;

    if (settlement) {
      // 정산 정보가 있으면 DB 값 사용
      feeAmount = settlement.fee_amount || 0;
      vatAmount = settlement.vat_amount || 0;
      appraisalFee = settlement.appraisal_fee || 0;
      appraisalVat = settlement.appraisal_vat || 0;
      grandTotal = settlement.grandTotal || 0;
    } else if (allItems.length > 0) {
      // 정산 정보가 없으면 계산
      // 사용자 수수료율 조회
      const [userRows] = await connection.query(
        "SELECT commission_rate FROM users WHERE id = ?",
        [userId],
      );
      const userCommissionRate =
        userRows.length > 0 ? userRows[0].commission_rate : null;

      feeAmount = Math.max(
        calculateFee(totalKoreanPrice, userCommissionRate),
        10000,
      );
      vatAmount = Math.round((feeAmount / 1.1) * 0.1);
      appraisalFee = appraisalCount * 16500;
      appraisalVat = Math.round(appraisalFee / 11);
      grandTotal = totalKoreanPrice + feeAmount + appraisalFee;
    }

    res.json({
      userId,
      date,
      items: itemsWithKoreanPrice,
      itemCount: allItems.length,
      totalJapanesePrice,
      totalKoreanPrice,
      feeAmount,
      vatAmount,
      appraisalFee,
      appraisalVat,
      appraisalCount,
      grandTotal,
      completedAmount: settlement?.completedAmount || 0,
      paymentStatus: settlement?.paymentStatus || "unpaid",
      exchangeRate,
    });
  } catch (err) {
    console.error("Error fetching bid result detail:", err);
    res.status(500).json({ message: "Error fetching detail" });
  } finally {
    connection.release();
  }
});

module.exports = router;
