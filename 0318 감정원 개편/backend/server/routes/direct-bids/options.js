const express = require("express");
const router = express.Router();

const { pool } = require("../../utils/DB");
const { starAucCrawler } = require("../../crawlers/index");
const { notifyClientsOfChanges } = require("../crawler");

// 입찰 옵션 정보 제공 API
router.get("/bid-options/:itemId", async (req, res) => {
  const { itemId } = req.params;
  const { aucNum } = req.query;

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const userId = req.session.user.id;
  const connection = await pool.getConnection();

  try {
    // 1. 아이템 정보 조회
    const [items] = await connection.query(
      "SELECT * FROM crawled_items WHERE item_id = ? AND auc_num = ?",
      [itemId, aucNum],
    );

    if (items.length === 0) {
      return res.status(404).json({ message: "Item not found" });
    }

    const item = items[0];

    // 1-1. 3번 사이트(스타옥션)의 경우 crawlUpdateWithId로 최신 가격 확인
    if (item.auc_num == 3) {
      try {
        const crawler = starAucCrawler;

        if (crawler && crawler.crawlUpdateWithId) {
          console.log(
            `Checking latest price for item ${itemId} (auc_num=${item.auc_num})`,
          );
          const latestItemInfo = await crawler.crawlUpdateWithId(itemId, item);

          // 최신 정보가 있고 가격이나 날짜가 다르면 DB 업데이트
          if (latestItemInfo) {
            let needsUpdate = false;
            const updates = [];
            const updateValues = [];

            // 가격 업데이트 확인
            if (
              latestItemInfo.starting_price !== undefined &&
              parseFloat(latestItemInfo.starting_price) !==
                parseFloat(item.starting_price)
            ) {
              console.log(
                `Price changed for item ${itemId}: ${item.starting_price} -> ${latestItemInfo.starting_price}`,
              );
              updates.push("starting_price = ?");
              updateValues.push(latestItemInfo.starting_price);
              needsUpdate = true;

              // item 객체 업데이트
              item.starting_price = latestItemInfo.starting_price;
            }

            // 날짜 업데이트 확인
            if (latestItemInfo.scheduled_date) {
              // 날짜를 Date 객체로 변환하여 비교
              const latestDate = new Date(latestItemInfo.scheduled_date);
              const currentDate = new Date(item.scheduled_date);

              // 시간 값(timestamp)으로 비교
              if (latestDate.getTime() !== currentDate.getTime()) {
                console.log(
                  `Scheduled date changed for item ${itemId}: ${item.scheduled_date} -> ${latestItemInfo.scheduled_date}`,
                );
                updates.push("scheduled_date = ?");
                updateValues.push(latestItemInfo.scheduled_date);
                needsUpdate = true;

                // item 객체 업데이트
                item.scheduled_date = latestItemInfo.scheduled_date;
              }
            }

            // DB 업데이트가 필요하면 실행
            if (needsUpdate) {
              updateValues.push(itemId);
              updateValues.push(item.auc_num);
              pool.query(
                `UPDATE crawled_items SET ${updates.join(
                  ", ",
                )} WHERE item_id = ? AND auc_num = ?`,
                updateValues,
              );
              console.log(
                `Updated item ${itemId} (auc_num=${item.auc_num}) in database with latest info`,
              );
              notifyClientsOfChanges([{ item_id: itemId }]);
            }
          }
        }
      } catch (error) {
        // 크롤링에 실패해도 기존 가격으로 진행
        console.error(`Error checking latest price for item ${itemId}:`, error);
      }
    }

    // 2. 사용자의 현재 입찰 확인
    const [userBids] = await connection.query(
      "SELECT * FROM direct_bids WHERE item_id = ? AND user_id = ? AND status = 'active'",
      [itemId, userId],
    );

    const isFirstBid = userBids.length === 0;
    const currentBid = userBids.length > 0 ? userBids[0] : null;

    // 3. 경매장별 다음 유효 입찰가 계산
    let nextValidBid = null;
    let minIncrement = 1000; // 기본값

    switch (item.auc_num) {
      case "1": // 에코옥션 - 1000엔 단위
      case "4": // 메키키옥션 - 1000엔 단위
        minIncrement = 1000;
        nextValidBid =
          Math.ceil((parseFloat(item.starting_price) + minIncrement) / 1000) *
          1000;
        break;

      case "2": // 브랜드옥션 - 첫 입찰 1000엔, 이후 500엔
        if (isFirstBid) {
          minIncrement = 1000;
          nextValidBid =
            Math.ceil((parseFloat(item.starting_price) + minIncrement) / 1000) *
            1000;
        } else {
          minIncrement = 500;
          const currentPrice = currentBid
            ? parseFloat(currentBid.current_price)
            : parseFloat(item.starting_price);
          nextValidBid = Math.ceil((currentPrice + minIncrement) / 500) * 500;
        }
        break;

      case "3": // 스타옥션 - 자동 최소금액 계산
        // 스타옥션은 현재 최고가(starting_price가 실시간으로 업데이트됨)를 기준으로 계산
        const currentPrice = parseFloat(item.starting_price);
        const getIncrement = (price) => {
          if (price >= 0 && price <= 999) return 100;
          if (price >= 1000 && price <= 9999) return 500;
          if (price >= 10000 && price <= 29999) return 1000;
          if (price >= 30000 && price <= 49999) return 2000;
          if (price >= 50000 && price <= 99999) return 3000;
          if (price >= 100000 && price <= 299999) return 5000;
          if (price >= 300000 && price <= 999999) return 10000;
          return 30000; // 1,000,000엔 이상
        };

        minIncrement = getIncrement(currentPrice);
        nextValidBid = currentPrice + minIncrement;
        break;

      default:
        minIncrement = 1000;
        nextValidBid =
          Math.ceil((parseFloat(item.starting_price) + minIncrement) / 1000) *
          1000;
    }

    res.status(200).json({
      itemId: itemId,
      auctionNum: item.auc_num,
      isFirstBid: isFirstBid,
      currentPrice: item.starting_price,
      currentBid: currentBid ? currentBid.current_price : null,
      nextValidBid: nextValidBid,
      minIncrement: minIncrement,
      rules: {
        1: { description: "1,000엔 단위 입찰", unit: 1000 },
        2: {
          description: isFirstBid
            ? "첫 입찰: 1,000엔 단위"
            : "이후 입찰: 500엔 단위",
          unit: isFirstBid ? 1000 : 500,
        },
        3: { description: "자동 최소금액 계산", unit: minIncrement },
        4: { description: "1,000엔 단위 입찰", unit: 1000 },
      }[item.auc_num],
    });
  } catch (err) {
    console.error("Error getting bid options:", err);
    res.status(500).json({ message: "Error getting bid options" });
  } finally {
    connection.release();
  }
});

module.exports = router;

