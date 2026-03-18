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
 * POST /api/bid-results/direct/:id/request-appraisal
 * 직접 경매 감정서 신청
 */
router.post("/direct/:id/request-appraisal", async (req, res) => {
  const bidId = req.params.id;

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const userId = req.session.user.id;
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [bids] = await connection.query(
      `SELECT d.*, i.brand, i.title, i.category, i.image, i.additional_images, i.scheduled_date
       FROM direct_bids d 
       JOIN crawled_items i ON d.item_id = i.item_id 
       WHERE d.id = ? AND d.status = 'completed' AND d.winning_price > 0`,
      [bidId],
    );

    if (
      bids.length === 0 ||
      !(bids[0].user_id == userId || userId == "admin")
    ) {
      await connection.rollback();
      return res.status(404).json({
        message: "낙찰된 상품을 찾을 수 없거나 접근 권한이 없습니다.",
      });
    }

    const bid = bids[0];

    if (bid.appr_id) {
      await connection.rollback();
      return res.status(400).json({
        message: "이미 감정서를 신청했습니다.",
        appraisal_id: bid.appr_id,
      });
    }

    // 계정 정보 조회
    const [accounts] = await connection.query(
      `SELECT account_type, deposit_balance, daily_limit, daily_used 
      FROM user_accounts 
      WHERE user_id = ?`,
      [bid.user_id],
    );

    const account = accounts[0];
    const isIndividual = account?.account_type === "individual";

    // 환율 조회 및 원화 환산
    const settlementDate = new Date(bid.scheduled_date)
      .toISOString()
      .split("T")[0];
    const exchangeRate = await getExchangeRate(settlementDate);
    const krwAmount = Math.round(bid.winning_price * exchangeRate);
    const appraisalFee = 16500; // 감정비 (정산 시 appraisalCount * 16500과 동일)

    // 예치금/한도 차감 (별도 트랜잭션)
    const deductConnection = await pool.getConnection();
    try {
      await deductConnection.beginTransaction();

      if (isIndividual) {
        await deductDeposit(
          deductConnection,
          bid.user_id,
          appraisalFee,
          "appraisal",
          bidId,
          `Direct auction appraisal fee for ${bid.title}`,
        );
      } else {
        await deductLimit(
          deductConnection,
          bid.user_id,
          appraisalFee,
          "appraisal",
          bidId,
          `Direct auction appraisal fee for ${bid.title}`,
        );
      }

      await deductConnection.commit();
      console.log(
        `[Direct Appraisal] ${isIndividual ? "Deposit" : "Limit"} deducted: ₩${appraisalFee.toLocaleString()} for bid ${bidId}`,
      );
    } catch (err) {
      await deductConnection.rollback();
      console.error(
        `[Direct Appraisal] Failed to deduct ${isIndividual ? "deposit" : "limit"}:`,
        err,
      );
      throw err;
    } finally {
      deductConnection.release();
    }

    const { appraisal_id, certificate_number } =
      await createAppraisalFromAuction(
        connection,
        bid,
        {
          brand: bid.brand,
          title: bid.title,
          category: bid.category,
          image: bid.image,
          additional_images: bid.additional_images,
        },
        userId,
      );

    await connection.query("UPDATE direct_bids SET appr_id = ? WHERE id = ?", [
      appraisal_id,
      bidId,
    ]);

    await connection.commit();

    // 정산 업데이트 및 조정
    try {
      await createOrUpdateSettlement(bid.user_id, settlementDate);
      await adjustDepositBalance(
        bid.user_id,
        bid.winning_price,
        settlementDate,
        bid.title,
      );
    } catch (err) {
      console.error(`Error updating settlement for direct appraisal:`, err);
    }

    // 잔액 확인 및 경고
    const [updatedAccounts] = await pool.query(
      `SELECT account_type, deposit_balance, daily_limit, daily_used 
      FROM user_accounts 
      WHERE user_id = ?`,
      [bid.user_id],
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
