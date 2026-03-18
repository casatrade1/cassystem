const {
  ecoAucCrawler,
  brandAucCrawler,
  mekikiAucCrawler,
} = require("../../crawlers/index");
const { validateBidByAuction } = require("../../utils/submitBid");
const { getUserCommissionRate } = require("../../utils/settlement");
const {
  calculateFee,
  calculateTotalPrice,
} = require("../../utils/calculate-fee");
const { getExchangeRate } = require("../../utils/exchange-rate");
const { deductDeposit, deductLimit } = require("../../utils/deposit");
const { isAdminUser, isSuperAdminUser } = require("../../utils/adminAccess");
const {
  ensureAllowDirectFinalLiveBidColumn,
} = require("../../utils/userBidPermissions");
const { logCrawlAction, detectSourceType } = require("../../utils/crawlLogger");

function getFinalLiveBidLogContext(aucNum) {
  switch (String(aucNum)) {
    case "1":
      return {
        auctionNum: 1,
        auctionName: "EcoAuc",
        source: "https://www.ecoauc.com",
        endpoint: "/client/pre-bids/add",
      };
    case "2":
      return {
        auctionNum: 2,
        auctionName: "BrandAuc",
        source: "https://u.brand-auc.com",
        endpoint: "/api/v1/auction/nyusatsu/create",
      };
    case "4":
      return {
        auctionNum: 4,
        auctionName: "MekikiAuc",
        source: "https://api-prod-auction.mekiki.ai",
        endpoint: "/api/events/:eventId/items/:itemId/auto_bid",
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

function createHttpError(statusCode, body) {
  const error = new Error(body?.message || "Request failed");
  error.statusCode = statusCode;
  error.body = body;
  return error;
}

async function submitFinalLiveBid({
  pool,
  bidId,
  userId,
  finalPrice,
  sessionUser = null,
}) {
  await ensureAllowDirectFinalLiveBidColumn(pool);
  const connection = await pool.getConnection();
  let committed = false;
  let logContext = getFinalLiveBidLogContext(null);
  let itemIdForLog = null;

  try {
    await connection.beginTransaction();

    // 1. 입찰 정보와 상품 정보 확인
    const [bids] = await connection.query(
      `SELECT l.*, i.scheduled_date, i.original_scheduled_date, i.auc_num, i.additional_info, i.starting_price, i.category
       FROM live_bids l 
       JOIN crawled_items i ON l.item_id = i.item_id 
       WHERE l.id = ?`,
      [bidId],
    );

    if (bids.length === 0) {
      await connection.rollback();
      throw createHttpError(404, { message: "Bid not found" });
    }

    const bid = bids[0];
    logContext = getFinalLiveBidLogContext(bid.auc_num);
    itemIdForLog = bid.item_id ? String(bid.item_id) : null;

    if (bid.user_id !== userId) {
      await connection.rollback();
      throw createHttpError(403, { message: "Not authorized to update this bid" });
    }

    if (bid.status !== "second" && bid.status !== "first") {
      await connection.rollback();
      throw createHttpError(400, {
        message: "Bid is not in first or second stage",
      });
    }

    // 이미 다른 관리자 계정이 같은 상품을 최종입찰한 경우 차단
    const [lockedByAdminFinal] = await connection.query(
      `
        SELECT lb.id
        FROM live_bids lb
        JOIN users au ON au.id = lb.user_id
        LEFT JOIN admin_panel_permissions app ON app.user_id = au.id
        WHERE lb.item_id = ?
          AND lb.status = 'final'
          AND lb.user_id <> ?
          AND (
            LOWER(COALESCE(au.role, '')) LIKE '%admin%'
            OR LOWER(COALESCE(au.login_id, '')) = 'admin'
            OR app.user_id IS NOT NULL
          )
        LIMIT 1
        FOR UPDATE
      `,
      [bid.item_id, userId],
    );

    if (lockedByAdminFinal.length > 0) {
      await connection.rollback();
      throw createHttpError(409, {
        message: "다른 사람에 의해 최종 입찰 진행중입니다.",
      });
    }

    if (bid.status === "first") {
      if (!isAdminUser(sessionUser)) {
        await connection.rollback();
        throw createHttpError(400, { message: "Bid is not in second stage" });
      }

      if (!isSuperAdminUser(sessionUser)) {
        const [permissions] = await connection.query(
          "SELECT allow_direct_final_live_bid FROM admin_panel_permissions WHERE user_id = ? LIMIT 1",
          [userId],
        );
        const canDirectFinal =
          Number(permissions?.[0]?.allow_direct_final_live_bid || 0) === 1;
        if (!canDirectFinal) {
          await connection.rollback();
          throw createHttpError(403, {
            message:
              "해당 관리자 계정은 2차 제안 없이 최종 입찰 권한이 비활성화되어 있습니다.",
          });
        }
      }
    }

    // 2. 시간 제한 체크
    const now = new Date();
    const baseScheduledDate =
      isAdminUser(sessionUser) && bid.original_scheduled_date
        ? bid.original_scheduled_date
        : bid.scheduled_date;
    const scheduledDate = new Date(baseScheduledDate);
    const deadline = new Date(scheduledDate);
    deadline.setHours(23, 59, 59, 999);

    if (now > deadline) {
      await connection.rollback();
      throw createHttpError(400, {
        message:
          "최종 입찰 시간이 종료되었습니다. (경매일 저녁 12시까지만 가능)",
        deadline: deadline.toISOString(),
        scheduled_date: baseScheduledDate,
      });
    }

    // 3. 금액 검증
    if (finalPrice <= bid.starting_price) {
      await connection.rollback();
      throw createHttpError(400, {
        message: `입찰 금액은 시작가보다 높아야 합니다.`,
        starting_price: bid.starting_price,
      });
    }

    const currentHighestPrice = bid.starting_price;
    const validation = validateBidByAuction(
      bid.auc_num,
      finalPrice,
      currentHighestPrice,
      true,
    );

    if (!validation.valid) {
      await connection.rollback();
      throw createHttpError(400, {
        message: validation.message,
      });
    }

    // 4. 환율 조회
    const exchangeRate = await getExchangeRate();

    // 5. 차감액 계산 - 계정 타입별 분리
    const totalPrice = calculateTotalPrice(
      finalPrice,
      bid.auc_num,
      bid.category,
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

    if (!account) {
      await connection.query(
        'INSERT INTO user_accounts (user_id, account_type, deposit_balance) VALUES (?, \"individual\", 0)',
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
    const deductAmount =
      account.account_type === "individual"
        ? totalPrice + platformFee // 개인: 수수료 포함
        : totalPrice; // 기업: 수수료 제외

    // 8. 예치금/한도 체크 (부족 시 거부)
    if (account.account_type === "individual") {
      if (account.deposit_balance < deductAmount) {
        await connection.rollback();
        throw createHttpError(400, {
          message: "예치금 부족",
          required: deductAmount,
          current: account.deposit_balance,
          deficit: deductAmount - account.deposit_balance,
        });
      }
    } else {
      const available = account.daily_limit - account.daily_used;
      if (available < deductAmount) {
        await connection.rollback();
        throw createHttpError(400, {
          message: "일일 한도 초과",
          required: deductAmount,
          available: available,
        });
      }
    }

    // 8. 입찰 상태 변경
    await connection.query(
      'UPDATE live_bids SET final_price = ?, status = \"final\" WHERE id = ?',
      [finalPrice, bidId],
    );

    // 9. Commit (크롤러가 DB 조회하므로 데드락 방지)
    await connection.commit();
    committed = true;

    // 10. 크롤러 처리 (주 로직)
    if (bid.auc_num == 1 && ecoAucCrawler) {
      ecoAucCrawler.liveBid(bid.item_id, finalPrice);
      ecoAucCrawler.addWishlist(bid.item_id, 1);
    } else if (bid.auc_num == 2 && brandAucCrawler) {
      brandAucCrawler.liveBid(bid.item_id, finalPrice);
      const additionalInfo =
        typeof bid.additional_info === "string"
          ? JSON.parse(bid.additional_info)
          : bid.additional_info || {};
      brandAucCrawler.addWishlist(
        bid.item_id,
        "A",
        additionalInfo.kaisaiKaisu || 0,
      );
    } else if (bid.auc_num == 4 && mekikiAucCrawler) {
      const additionalInfo =
        typeof bid.additional_info === "string"
          ? JSON.parse(bid.additional_info)
          : bid.additional_info || {};
      mekikiAucCrawler.liveBid(bid.item_id, finalPrice, additionalInfo.event_id);
      mekikiAucCrawler.addWishlist(bid.item_id, additionalInfo.event_id);
    }

    // 11. 예치금/한도 차감 (별도 트랜잭션)
    const newConnection = await pool.getConnection();
    try {
      await newConnection.beginTransaction();

      if (account.account_type === "individual") {
        await deductDeposit(
          newConnection,
          userId,
          deductAmount,
          "live_bid",
          bidId,
          `현장경매 최종입찰 차감 (환율: ${exchangeRate.toFixed(2)})`,
        );
      } else {
        await deductLimit(
          newConnection,
          userId,
          deductAmount,
          "live_bid",
          bidId,
          `현장경매 최종입찰 차감 (환율: ${exchangeRate.toFixed(2)})`,
        );
      }

      await newConnection.commit();
    } catch (err) {
      await newConnection.rollback();
      console.error("예치금 차감 실패:", err);

      // 차감 실패 시 입찰도 롤백
      const rollbackConnection = await pool.getConnection();
      try {
        await rollbackConnection.query(
          'UPDATE live_bids SET status = \"cancelled\" WHERE id = ?',
          [bidId],
        );
      } finally {
        rollbackConnection.release();
      }

      throw createHttpError(500, {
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
      itemId: itemIdForLog,
      sourceType: detectSourceType(logContext.source),
      source: logContext.source,
      endpoint: logContext.endpoint,
      itemCount: 1,
      success: true,
      message: "live final bid submitted",
      meta: {
        bidId: Number(bidId),
        finalPrice: Number(finalPrice),
        deductAmount,
        userId: Number(userId),
      },
    });

    return { status: "final", deductAmount };
  } catch (err) {
    if (!committed) {
      await connection.rollback();
    }

    await logCrawlAction({
      actionType: "bid",
      auctionNum: logContext.auctionNum,
      auctionName: logContext.auctionName,
      itemId: itemIdForLog,
      sourceType: detectSourceType(logContext.source),
      source: logContext.source,
      endpoint: logContext.endpoint,
      itemCount: 1,
      success: false,
      message: "live final bid failed",
      errorMessage: err.message,
      meta: {
        bidId: Number(bidId),
        finalPrice: Number(finalPrice),
        userId: Number(userId),
      },
    });
    throw err;
  } finally {
    connection.release();
  }
}

module.exports = { submitFinalLiveBid };
