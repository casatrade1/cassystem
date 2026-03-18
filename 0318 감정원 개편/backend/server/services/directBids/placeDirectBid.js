const { pool } = require("../../utils/DB");
const submitBid = require("../../utils/submitBid");
const { validateBidUnit } = require("../../utils/submitBid");
const { getUserCommissionRate } = require("../../utils/settlement");
const { calculateFee, calculateTotalPrice } = require("../../utils/calculate-fee");
const { getExchangeRate } = require("../../utils/exchange-rate");
const {
  deductDeposit,
  refundDeposit,
  deductLimit,
  refundLimit,
  getBidDeductAmount,
} = require("../../utils/deposit");
const { processItem } = require("../../utils/processItem");
const { logCrawlAction, detectSourceType } = require("../../utils/crawlLogger");

class HttpError extends Error {
  constructor(status, body) {
    super(body?.message || "Request failed");
    this.status = status;
    this.body = body;
  }
}

function getDirectBidLogContext(aucNum) {
  switch (String(aucNum)) {
    case "1":
      return {
        auctionNum: 1,
        auctionName: "EcoAuc",
        source: "https://www.ecoauc.com",
        endpoint: "/client/timelimit-auctions/bid",
      };
    case "2":
      return {
        auctionNum: 2,
        auctionName: "BrandAuc",
        source: "https://bid.brand-auc.com",
        endpoint: "/api/v1/brand-bid/jizen-nyusatsu/",
      };
    case "3":
      return {
        auctionNum: 3,
        auctionName: "StarAuc",
        source: "https://www.starbuyers-global-auction.com",
        endpoint: "/front_api/item/bid",
      };
    case "5":
      return {
        auctionNum: 5,
        auctionName: "PenguinAuc",
        source: "https://penguin-auction.jp",
        endpoint: "/auction/ajax_bid",
      };
    default:
      return {
        auctionNum: Number(aucNum) || null,
        auctionName: null,
        source: null,
        endpoint: null,
      };
  }
}

async function placeDirectBid({ user, body }) {
  const { itemId, aucNum, currentPrice, autoSubmit = true } = body;
  const logContext = getDirectBidLogContext(aucNum);
  const userId = user?.id;
  let bidId = null;
  let deductAmount = null;

  if (!itemId || !aucNum || !currentPrice) {
    throw new HttpError(400, {
      message: "Item ID, auction number, and price are required",
    });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 1. 아이템 정보 확인
    const [items] = await connection.query(
      "SELECT * FROM crawled_items WHERE item_id = ? AND auc_num = ?",
      [itemId, aucNum],
    );

    if (items.length === 0) {
      await connection.rollback();
      throw new HttpError(404, { message: "Item not found" });
    }

    const item = items[0];

    if (!item.description) {
      console.log(
        `[Direct Bid] Triggering background detail fetch for ${itemId}`,
      );
      processItem(itemId, aucNum).catch((err) => {
        console.error(`[Background] Failed to process ${itemId}:`, err.message);
      });
    }

    // 2. 경매 종료 확인
    const now = new Date();
    const scheduledDate = new Date(item.scheduled_date);

    if (scheduledDate < now) {
      await connection.rollback();
      throw new HttpError(400, {
        message: "Auction has already ended",
        scheduled_date: item.scheduled_date,
      });
    }

    // 3. 단위 검증
    const unitValidation = validateBidUnit(
      item.auc_num,
      currentPrice,
      item.starting_price,
    );

    if (!unitValidation.valid) {
      await connection.rollback();
      throw new HttpError(400, { message: unitValidation.message });
    }

    // 4. 환율 조회
    const exchangeRate = await getExchangeRate();

    // 5. 차감액 계산 - 계정 타입별 분리
    const totalPrice = calculateTotalPrice(
      currentPrice,
      item.auc_num,
      item.category,
      exchangeRate,
    );
    const userCommissionRate = await getUserCommissionRate(userId);
    const platformFee = calculateFee(totalPrice, userCommissionRate);

    // 6. 계정 정보 조회
    const [accounts] = await connection.query(
      "SELECT account_type, deposit_balance, daily_limit, daily_used FROM user_accounts WHERE user_id = ?",
      [userId],
    );

    let account = accounts[0];

    // 계정 없으면 생성 (개인 회원 기본)
    if (!account) {
      await connection.query(
        'INSERT INTO user_accounts (user_id, account_type, deposit_balance) VALUES (?, "individual", 0)',
        [userId],
      );
      account = {
        account_type: "individual",
        deposit_balance: 0,
        daily_limit: 0,
        daily_used: 0,
      };
    }

    // 7. 계정 타입별 차감액 결정
    if (account.account_type === "individual") {
      deductAmount = totalPrice + platformFee; // 개인: 수수료 포함
    } else {
      deductAmount = totalPrice; // 기업: 수수료 제외
    }

    // 8. 예치금/한도 체크 (부족 시 거부)
    if (account.account_type === "individual") {
      if (account.deposit_balance < deductAmount) {
        await connection.rollback();
        throw new HttpError(400, {
          message: "예치금 부족",
          required: deductAmount,
          current: account.deposit_balance,
          deficit: deductAmount - account.deposit_balance,
        });
      }
    } else {
      // corporate
      const available = account.daily_limit - account.daily_used;
      if (available < deductAmount) {
        await connection.rollback();
        throw new HttpError(400, {
          message: "일일 한도 초과",
          required: deductAmount,
          available: available,
        });
      }
    }

    // 8. UPSERT로 입찰 생성/업데이트
    const [result] = await connection.query(
      `INSERT INTO direct_bids (user_id, item_id, current_price, status) 
       VALUES (?, ?, ?, 'active')
       ON DUPLICATE KEY UPDATE 
         current_price = VALUES(current_price),
         status = 'active',
         id = LAST_INSERT_ID(id)`,
      [userId, itemId, currentPrice],
    );

    bidId = result.insertId;

    // 9. Commit (submitBid가 DB 조회하므로 데드락 방지)
    await connection.commit();

    // 10. API 호출 (주 로직)
    if (autoSubmit) {
      const submissionResult = await submitBid(
        { bid_id: bidId, price: currentPrice },
        item,
      );

      if (!submissionResult || !submissionResult.success) {
        // API 실패 시 물리 삭제하지 않고 취소 상태로 보존
        await pool.query(
          "UPDATE direct_bids SET status = 'cancelled', shipping_status = 'pending' WHERE id = ?",
          [bidId],
        );
        throw new HttpError(409, {
          message: "지금은 입찰할 수 없는 상태입니다.",
          error: submissionResult?.error || "Unknown error",
        });
      }
    }

    // 11. API 성공 → 예치금/한도 차감 + 낮은 입찰 취소 (같은 트랜잭션)
    const newConnection = await pool.getConnection();
    try {
      await newConnection.beginTransaction();

      if (account.account_type === "individual") {
        await deductDeposit(
          newConnection,
          userId,
          deductAmount,
          "direct_bid",
          bidId,
          `직접경매 입찰 차감 (환율: ${exchangeRate.toFixed(2)})`,
        );
      } else {
        await deductLimit(
          newConnection,
          userId,
          deductAmount,
          "direct_bid",
          bidId,
          `직접경매 입찰 차감 (환율: ${exchangeRate.toFixed(2)})`,
        );
      }

      // 낮은 입찰 취소 및 예치금/한도 복구 (같은 트랜잭션 내에서 원자적 처리)
      // 1) 취소할 낮은 입찰들 조회
      const [lowerBids] = await newConnection.query(
        `SELECT d.id, d.user_id, d.current_price, u.account_type 
         FROM direct_bids d
         JOIN user_accounts u ON d.user_id = u.user_id
         WHERE d.item_id = ? AND d.current_price < ? AND d.status = 'active' AND d.id != ?`,
        [itemId, currentPrice, bidId],
      );

      // 2) 각 낮은 입찰에 대해 예치금/한도 복구
      for (const lowerBid of lowerBids) {
        const lowerBidDeductAmount = await getBidDeductAmount(
          newConnection,
          lowerBid.id,
          "direct_bid",
        );

        if (lowerBidDeductAmount > 0) {
          if (lowerBid.account_type === "individual") {
            await refundDeposit(
              newConnection,
              lowerBid.user_id,
              lowerBidDeductAmount,
              "direct_bid",
              lowerBid.id,
              "상위 입찰로 인한 취소 환불",
            );
          } else {
            await refundLimit(
              newConnection,
              lowerBid.user_id,
              lowerBidDeductAmount,
              "direct_bid",
              lowerBid.id,
              "상위 입찰로 인한 취소 환불",
            );
          }
        }
      }

      // 3) 낮은 입찰 상태 변경
      await newConnection.query(
        "UPDATE direct_bids SET status = 'cancelled' WHERE item_id = ? AND current_price < ? AND status = 'active' AND id != ?",
        [itemId, currentPrice, bidId],
      );

      await newConnection.commit();
    } catch (err) {
      await newConnection.rollback();
      console.error("예치금 차감 실패:", err);

      // 차감 실패 시 입찰도 롤백
      const rollbackConnection = await pool.getConnection();
      try {
        await rollbackConnection.query(
          "UPDATE direct_bids SET status = 'cancelled' WHERE id = ?",
          [bidId],
        );
      } finally {
        rollbackConnection.release();
      }

      throw new HttpError(500, {
        message: "예치금 차감 실패로 입찰이 취소되었습니다",
        error: err.message,
      });
    } finally {
      newConnection.release();
    }

    await logCrawlAction({
      actionType: "bid",
      auctionNum: logContext.auctionNum,
      auctionName: logContext.auctionName,
      itemId: String(itemId),
      sourceType: detectSourceType(logContext.source),
      source: logContext.source,
      endpoint: logContext.endpoint,
      itemCount: 1,
      success: true,
      message: "direct bid submitted",
      meta: {
        bidId,
        currentPrice: Number(currentPrice),
        deductAmount,
        userId: Number(userId),
        autoSubmit: Boolean(autoSubmit),
      },
    });

    return {
      status: 201,
      body: {
        message: "입찰이 성공적으로 제출되었습니다",
        bidId: bidId,
        status: "active",
        currentPrice,
        deductAmount,
        submitted: true,
      },
    };
  } catch (err) {
    try {
      await connection.rollback();
    } catch (_) {
      // ignore
    }

    await logCrawlAction({
      actionType: "bid",
      auctionNum: logContext.auctionNum,
      auctionName: logContext.auctionName,
      itemId: String(itemId),
      sourceType: detectSourceType(logContext.source),
      source: logContext.source,
      endpoint: logContext.endpoint,
      itemCount: 1,
      success: false,
      message: "direct bid failed",
      errorMessage: err.message,
      meta: {
        bidId,
        currentPrice: Number(currentPrice),
        userId: Number(userId),
        autoSubmit: Boolean(autoSubmit),
      },
    });

    if (err instanceof HttpError) throw err;
    console.error("Error placing bid:", err);
    throw new HttpError(500, { message: "Error placing bid" });
  } finally {
    connection.release();
  }
}

module.exports = {
  placeDirectBid,
  HttpError,
};
