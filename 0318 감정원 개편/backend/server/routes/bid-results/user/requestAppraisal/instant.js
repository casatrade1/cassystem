const express = require("express");
const router = express.Router();

const {
  pool,
  createAppraisalFromAuction,
  createOrUpdateSettlement,
  adjustDepositBalance,
  getExchangeRate,
  deductDeposit,
  refundDeposit,
  deductLimit,
  refundLimit,
} = require("../shared");

/**
 * POST /api/bid-results/instant/:id/request-appraisal
 * 즉시 구매 감정서 신청
 */
router.post("/instant/:id/request-appraisal", async (req, res) => {
  const bidId = req.params.id;

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const userId = req.session.user.id;
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [purchases] = await connection.query(
      `SELECT p.*, i.brand, i.title, i.category, i.image, i.additional_images, i.scheduled_date
       FROM instant_purchases p
       LEFT JOIN crawled_items i ON p.item_id = i.item_id
       WHERE p.id = ? AND p.status = 'completed' AND p.purchase_price > 0`,
      [bidId],
    );

    if (
      purchases.length === 0 ||
      !(purchases[0].user_id == userId || userId == "admin")
    ) {
      await connection.rollback();
      return res.status(404).json({
        message: "구매 완료된 상품을 찾을 수 없거나 접근 권한이 없습니다.",
      });
    }

    const purchase = purchases[0];

    if (purchase.appr_id) {
      await connection.rollback();
      return res.status(400).json({
        message: "이미 감정서를 신청했습니다.",
        appraisal_id: purchase.appr_id,
      });
    }

    // 계정 정보 조회
    const [accounts] = await connection.query(
      `SELECT account_type, deposit_balance, daily_limit, daily_used
      FROM user_accounts
      WHERE user_id = ?`,
      [purchase.user_id],
    );

    const account = accounts[0];
    const isIndividual = account?.account_type === "individual";

    // 환율 조회 및 원화 환산
    const settlementDate = new Date(
      purchase.completed_at || purchase.scheduled_date || new Date(),
    )
      .toISOString()
      .split("T")[0];
    const exchangeRate = await getExchangeRate(settlementDate);
    const krwAmount = Math.round(purchase.purchase_price * exchangeRate);
    const appraisalFee = 16500; // 감정비 (정산 시 appraisalCount * 16500과 동일)

    // 예치금/한도 차감 (별도 트랜잭션)
    const deductConnection = await pool.getConnection();
    try {
      await deductConnection.beginTransaction();

      if (isIndividual) {
        await deductDeposit(
          deductConnection,
          purchase.user_id,
          appraisalFee,
          "appraisal",
          bidId,
          `Instant purchase appraisal fee for ${purchase.title || purchase.item_id}`,
        );
      } else {
        await deductLimit(
          deductConnection,
          purchase.user_id,
          appraisalFee,
          "appraisal",
          bidId,
          `Instant purchase appraisal fee for ${purchase.title || purchase.item_id}`,
        );
      }

      await deductConnection.commit();
      console.log(
        `[Instant Appraisal] ${isIndividual ? "Deposit" : "Limit"} deducted: ₩${appraisalFee.toLocaleString()} for purchase ${bidId}`,
      );
    } catch (err) {
      await deductConnection.rollback();
      console.error(
        `[Instant Appraisal] Failed to deduct ${isIndividual ? "deposit" : "limit"}:`,
        err,
      );
      throw err;
    } finally {
      deductConnection.release();
    }

    const { appraisal_id, certificate_number } = await createAppraisalFromAuction(
      connection,
      {
        ...purchase,
        winning_price: purchase.purchase_price,
      },
      {
        brand: purchase.brand,
        title: purchase.title,
        category: purchase.category,
        image: purchase.image,
        additional_images: purchase.additional_images,
      },
      userId,
    );

    await connection.query(
      "UPDATE instant_purchases SET appr_id = ? WHERE id = ?",
      [appraisal_id, bidId],
    );

    await connection.commit();

    // 정산 업데이트 및 조정
    try {
      await createOrUpdateSettlement(purchase.user_id, settlementDate);
      await adjustDepositBalance(
        purchase.user_id,
        purchase.purchase_price,
        settlementDate,
        purchase.title || purchase.item_id,
      );
    } catch (err) {
      console.error(`Error updating settlement for instant appraisal:`, err);
    }

    // 잔액 확인 및 경고
    const [updatedAccounts] = await pool.query(
      `SELECT account_type, deposit_balance, daily_limit, daily_used
      FROM user_accounts
      WHERE user_id = ?`,
      [purchase.user_id],
    );

    let balanceWarning = null;
    if (updatedAccounts[0]) {
      const acc = updatedAccounts[0];
      if (acc.account_type === "individual" && acc.deposit_balance < 0) {
        balanceWarning = `예치금 잔액이 부족합니다. 현재 잔액: ¥${acc.deposit_balance.toLocaleString()}`;
      } else if (
        acc.account_type === "corporate" &&
        acc.daily_used >= acc.daily_limit
      ) {
        balanceWarning = `일일 한도가 초과되었습니다. 사용액: ¥${acc.daily_used.toLocaleString()} / 한도: ¥${acc.daily_limit.toLocaleString()}`;
      }
    }

    res.status(201).json({
      message: "감정서 신청이 완료되었습니다.",
      appraisal_id,
      certificate_number,
      status: "pending",
      appraisal_fee: appraisalFee,
      balanceWarning,
    });
  } catch (err) {
    await connection.rollback();
    console.error("감정서 신청 중 오류 발생:", err);
    res.status(500).json({
      message: err.message || "감정서 신청 중 오류가 발생했습니다.",
    });
  } finally {
    connection.release();
  }
});

module.exports = router;
