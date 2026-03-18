const express = require("express");
const router = express.Router();

const { pool } = require("../../utils/DB");
const { processItem } = require("../../utils/processItem");
const { isAdminUser } = require("../../utils/adminAccess");
const { logCrawlAction, detectSourceType } = require("../../utils/crawlLogger");

function getLiveBidLogContext(aucNum) {
  const names = {
    1: "EcoAuc",
    2: "BrandAuc",
    3: "StarAuc",
    4: "MekikiAuc",
    5: "PenguinAuc",
  };

  return {
    auctionNum: Number(aucNum) || null,
    auctionName: names[Number(aucNum)] || null,
    source: "internal",
    endpoint: "/api/live-bids",
  };
}

// 고객의 1차 입찰 제출
// 1차 입찰 제출 부분 수정 (기존 router.post("/", async (req, res) => { 부분)
router.post("/", async (req, res) => {
  const { itemId, aucNum, firstPrice } = req.body;
  const logContext = getLiveBidLogContext(aucNum);

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const userId = req.session.user.id;

  if (!itemId || !aucNum || !firstPrice) {
    return res.status(400).json({
      message: "Item ID, auction number, and first price are required",
    });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 상품 정보 체크 (scheduled_date 포함)
    const [items] = await connection.query(
      "SELECT * FROM crawled_items WHERE item_id = ? AND auc_num = ?",
      [itemId, aucNum],
    );

    if (items.length === 0) {
      await connection.rollback();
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
        message: "live first bid failed",
        errorMessage: "Item not found",
        meta: { firstPrice: Number(firstPrice), userId: Number(userId) },
      });
      return res.status(404).json({ message: "Item not found" });
    }

    const item = items[0];

    // 이미 다른 관리자 계정이 최종입찰한 경우 신규 입찰 차단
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
      [itemId, userId],
    );

    if (lockedByAdminFinal.length > 0) {
      await connection.rollback();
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
        message: "live first bid failed",
        errorMessage: "Locked by another admin final bid",
        meta: { firstPrice: Number(firstPrice), userId: Number(userId) },
      });
      return res.status(409).json({
        message: "다른 사람에 의해 최종 입찰 진행중입니다.",
      });
    }

    if (!item.description) {
      console.log(
        `[Live Bid] Triggering background detail fetch for ${itemId}`,
      );
      processItem(itemId, aucNum).catch((err) => {
        console.error(`[Background] Failed to process ${itemId}:`, err.message);
      });
    }

    // 1차 입찰 시간 제한 체크
    // 관리자 계정의 live 입찰은 original_scheduled_date를 우선 기준으로 사용
    const now = new Date();
    const baseScheduledDate =
      isAdminUser(req.session.user) && item.original_scheduled_date
        ? item.original_scheduled_date
        : item.scheduled_date;
    const scheduledDate = new Date(baseScheduledDate);

    if (now > scheduledDate) {
      await connection.rollback();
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
        message: "live first bid failed",
        errorMessage: "First bid deadline passed",
        meta: { firstPrice: Number(firstPrice), userId: Number(userId) },
      });
      return res.status(400).json({
        message: "1차 입찰 시간이 종료되었습니다.",
        scheduled_date: baseScheduledDate,
      });
    }

    // 1차 입찰 금액 검증: starting price보다 높아야 함
    if (firstPrice <= item.starting_price) {
      await connection.rollback();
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
        message: "live first bid failed",
        errorMessage: "First price must be greater than starting price",
        meta: { firstPrice: Number(firstPrice), userId: Number(userId) },
      });
      return res.status(400).json({
        message: `입찰 금액은 시작가보다 높아야 합니다.`,
        starting_price: item.starting_price,
      });
    }

    // 이미 입찰한 내역이 있는지 체크 (FOR UPDATE로 락 걸기)
    const [existingBids] = await connection.query(
      "SELECT * FROM live_bids WHERE item_id = ? AND user_id = ? FOR UPDATE",
      [itemId, userId],
    );

    if (existingBids.length > 0) {
      await connection.rollback();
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
        message: "live first bid failed",
        errorMessage: "User already has a bid for this item",
        meta: { firstPrice: Number(firstPrice), userId: Number(userId) },
      });
      return res
        .status(400)
        .json({ message: "You already have a bid for this item" });
    }

    // 새 입찰 생성
    const [result] = await connection.query(
      'INSERT INTO live_bids (item_id, user_id, first_price, status) VALUES (?, ?, ?, "first")',
      [itemId, userId, firstPrice],
    );

    await connection.commit();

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
      message: "live first bid submitted",
      meta: {
        bidId: result.insertId,
        firstPrice: Number(firstPrice),
        userId: Number(userId),
      },
    });

    res.status(201).json({
      message: "First bid submitted successfully",
      bidId: result.insertId,
      status: "first",
      firstPrice,
    });
  } catch (err) {
    await connection.rollback();
    console.error("Error submitting first bid:", err);

    await logCrawlAction({
      actionType: "bid",
      auctionNum: logContext.auctionNum,
      auctionName: logContext.auctionName,
      itemId: itemId ? String(itemId) : null,
      sourceType: detectSourceType(logContext.source),
      source: logContext.source,
      endpoint: logContext.endpoint,
      itemCount: 1,
      success: false,
      message: "live first bid failed",
      errorMessage: err.message,
      meta: { firstPrice: Number(firstPrice), userId: Number(userId) },
    });

    // Duplicate entry error check
    if (err.code === "ER_DUP_ENTRY") {
      return res
        .status(400)
        .json({ message: "You already have a bid for this item" });
    }

    res.status(500).json({ message: "Error submitting bid" });
  } finally {
    connection.release();
  }
});

module.exports = router;
