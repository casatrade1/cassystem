const UPDATE_BATCH_SIZE = 200;
const {
  logCrawlAction,
  getCrawlerSourceInfo,
  detectSourceType,
} = require("../../utils/crawlLogger");

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function getChangedRows(result) {
  return Number(result?.changedRows ?? result?.affectedRows ?? 0);
}

async function updateByItemIdBatches(pool, sql, aucNum, itemIds) {
  if (!itemIds || itemIds.length === 0) {
    return 0;
  }

  let totalChanged = 0;
  const uniqueSortedIds = [...new Set(itemIds)].sort();
  const batches = chunkArray(uniqueSortedIds, UPDATE_BATCH_SIZE);

  for (const batchIds of batches) {
    const [result] = await pool.query(sql, [aucNum, batchIds]);
    totalChanged += getChangedRows(result);
  }

  return totalChanged;
}

function createCrawlUpdateForAuction({
  auctionConfig,
  pool,
  DBManager,
  crawlingStatus,
  processChangedBids,
  notifyClientsOfChanges,
  formatExecutionTime,
  isGlobalCrawlingActive,
}) {
  return async function crawlUpdateForAuction(aucNum) {
    const config = auctionConfig[aucNum];
    const { source, endpoint } = getCrawlerSourceInfo(config?.crawler);

    if (!config || !config.enabled) {
      console.log(`Auction ${aucNum} is not enabled`);
      return null;
    }

    if (isGlobalCrawlingActive()) {
      throw new Error("Another global crawling in progress");
    }

    if (crawlingStatus.update[aucNum]) {
      throw new Error(`Auction ${config.name} update already in progress`);
    }

    crawlingStatus.update[aucNum] = true;
    const startTime = Date.now();
    console.log(
      `[${config.name}] Starting update crawl at ${new Date().toISOString()}`,
    );

    try {
      let updates = await config.crawler.crawlUpdates();
      if (!updates) updates = [];

      if (updates.length === 0) {
        console.log(`[${config.name}] No updates found`);
        await logCrawlAction({
          actionType: "update",
          auctionNum: Number(aucNum),
          auctionName: config.name,
          sourceType: detectSourceType(source),
          source,
          endpoint,
          itemCount: 0,
          success: true,
          message: `[${config.name}] update completed (no changes)`,
          meta: { aucNum: Number(aucNum), auctionName: config.name },
        });
        return {
          aucNum,
          name: config.name,
          count: 0,
          changedItemsCount: 0,
          executionTime: formatExecutionTime(Date.now() - startTime),
        };
      }

      const itemIds = updates.map((item) => item.item_id);
      const [existingItems] = await pool.query(
        "SELECT item_id, bid_type, scheduled_date, starting_price FROM crawled_items WHERE item_id IN (?) AND auc_num = ?",
        [itemIds, aucNum],
      );

      const existingByKey = new Map(
        existingItems.map((item) => [`${item.item_id}::${item.bid_type}`, item]),
      );

      const changedItems = updates.filter((newItem) => {
        const key = `${newItem.item_id}::${newItem.bid_type || "direct"}`;
        const existingItem = existingByKey.get(key);

        if (!existingItem) {
          return false;
        }

        let dateChanged = false;
        if (newItem.scheduled_date) {
          const newDate = new Date(newItem.scheduled_date);
          const existingDate = new Date(existingItem.scheduled_date);
          dateChanged = newDate.getTime() !== existingDate.getTime();
        }

        let priceChanged = false;
        if (newItem.starting_price) {
          const newPrice = parseFloat(newItem.starting_price) || 0;
          const existingPrice = parseFloat(existingItem.starting_price) || 0;
          priceChanged = Math.abs(newPrice - existingPrice) > 0.01;
        }

        return dateChanged || priceChanged;
      });

      if (changedItems.length > 0) {
        console.log(`[${config.name}] Found ${changedItems.length} changed items`);
        await DBManager.updateItems(changedItems, "crawled_items");
        await processChangedBids(changedItems);
        notifyClientsOfChanges(changedItems);
      }

      // BrandAuc instant 전용:
      // - 미검출: is_enabled = 0
      // - SOLD: is_expired = 1
      // - 활성 검출: is_enabled = 1, is_expired = 0
      if (aucNum === 2 && config.crawler?.lastInstantUpdateSucceeded) {
        const instantActiveIds = config.crawler.lastInstantActiveItemIds || [];
        const instantSoldIds = config.crawler.lastInstantSoldItemIds || [];
        const instantSeenIds = config.crawler.lastInstantSeenItemIds || [];

        if (instantSeenIds.length > 0) {
          const [enabledInstantRows] = await pool.query(
            `
              SELECT item_id
              FROM crawled_items
              WHERE auc_num = ?
                AND bid_type = 'instant'
                AND JSON_UNQUOTE(JSON_EXTRACT(additional_info, '$.toriatsukaiKeitai')) = '6'
                AND is_enabled = 1
              ORDER BY item_id
            `,
            [aucNum],
          );
          const enabledInstantIds = enabledInstantRows.map((row) => row.item_id);
          const seenSet = new Set(instantSeenIds);
          const missingIds = enabledInstantIds.filter((id) => !seenSet.has(id));

          const disableMissingChanged = await updateByItemIdBatches(
            pool,
            `
              UPDATE crawled_items
              SET is_enabled = 0
              WHERE auc_num = ?
                AND bid_type = 'instant'
                AND JSON_UNQUOTE(JSON_EXTRACT(additional_info, '$.toriatsukaiKeitai')) = '6'
                AND item_id IN (?)
                AND is_enabled = 1
            `,
            aucNum,
            missingIds,
          );

          const enableSeenChanged = await updateByItemIdBatches(
            pool,
            `
              UPDATE crawled_items
              SET is_enabled = 1
              WHERE auc_num = ?
                AND bid_type = 'instant'
                AND JSON_UNQUOTE(JSON_EXTRACT(additional_info, '$.toriatsukaiKeitai')) = '6'
                AND item_id IN (?)
                AND is_enabled = 0
            `,
            aucNum,
            instantSeenIds,
          );

          let expireSoldChanged = 0;
          if (instantSoldIds.length > 0) {
            expireSoldChanged = await updateByItemIdBatches(
              pool,
              `
                UPDATE crawled_items
                SET is_expired = 1
                WHERE auc_num = ?
                  AND bid_type = 'instant'
                  AND JSON_UNQUOTE(JSON_EXTRACT(additional_info, '$.toriatsukaiKeitai')) = '6'
                  AND item_id IN (?)
                  AND is_expired = 0
              `,
              aucNum,
              instantSoldIds,
            );
          }

          let unexpireActiveChanged = 0;
          if (instantActiveIds.length > 0) {
            unexpireActiveChanged = await updateByItemIdBatches(
              pool,
              `
                UPDATE crawled_items
                SET is_expired = 0
                WHERE auc_num = ?
                  AND bid_type = 'instant'
                  AND JSON_UNQUOTE(JSON_EXTRACT(additional_info, '$.toriatsukaiKeitai')) = '6'
                  AND item_id IN (?)
                  AND is_expired = 1
              `,
              aucNum,
              instantActiveIds,
            );
          }

          if (
            disableMissingChanged > 0 ||
            enableSeenChanged > 0 ||
            expireSoldChanged > 0 ||
            unexpireActiveChanged > 0
          ) {
            console.log(
              `[${config.name}] Instant presence sync - disabled missing: ${disableMissingChanged}, enabled seen: ${enableSeenChanged}, expired sold: ${expireSoldChanged}, unexpired active: ${unexpireActiveChanged}`,
            );
          }
        } else {
          console.log(
            `[${config.name}] Instant presence sync skipped (no instant items detected)`,
          );
        }
      }

      const executionTime = Date.now() - startTime;
      console.log(
        `[${config.name}] Update crawl completed in ${formatExecutionTime(
          executionTime,
        )}`,
      );

      await logCrawlAction({
        actionType: "update",
        auctionNum: Number(aucNum),
        auctionName: config.name,
        itemId: updates.length === 1 ? updates[0]?.item_id : null,
        sourceType: detectSourceType(source),
        source,
        endpoint,
        itemCount: updates.length,
        success: true,
        message: `[${config.name}] update completed`,
        meta: {
          aucNum: Number(aucNum),
          auctionName: config.name,
          changedItemsCount: changedItems.length,
        },
      });

      return {
        aucNum,
        name: config.name,
        count: updates.length,
        changedItemsCount: changedItems.length,
        executionTime: formatExecutionTime(executionTime),
      };
    } catch (error) {
      console.error(`[${config.name}] Update crawl failed:`, error);
      await logCrawlAction({
        actionType: "update",
        auctionNum: Number(aucNum),
        auctionName: config.name,
        itemId: itemIds.length === 1 ? itemIds[0] : null,
        sourceType: detectSourceType(source),
        source,
        endpoint,
        itemCount: 0,
        success: false,
        errorMessage: error.message,
        message: `[${config.name}] update failed`,
        meta: { aucNum: Number(aucNum), auctionName: config.name },
      });
      throw error;
    } finally {
      crawlingStatus.update[aucNum] = false;
    }
  };
}

function createCrawlUpdateWithIdForAuction({
  auctionConfig,
  DBManager,
  crawlingStatus,
  processChangedBids,
  notifyClientsOfChanges,
  formatExecutionTime,
  isGlobalCrawlingActive,
}) {
  return async function crawlUpdateWithIdForAuction(aucNum, itemIds, originalItems) {
    const config = auctionConfig[aucNum];
    const { source, endpoint } = getCrawlerSourceInfo(config?.crawler);

    if (!config || !config.enabled) {
      console.log(`Auction ${aucNum} is not enabled`);
      return null;
    }

    if (isGlobalCrawlingActive()) {
      throw new Error("Another global crawling in progress");
    }

    if (crawlingStatus.updateWithId[aucNum]) {
      throw new Error(`Auction ${config.name} updateWithId already in progress`);
    }

    if (!itemIds || itemIds.length === 0) {
      await logCrawlAction({
        actionType: "update",
        auctionNum: Number(aucNum),
        auctionName: config.name,
        itemId: updates.length === 1 ? updates[0]?.item_id : null,
        sourceType: detectSourceType(source),
        source,
        endpoint,
        itemCount: 0,
        success: true,
        message: `[${config.name}] updateWithId completed (empty itemIds)`,
        meta: { aucNum: Number(aucNum), auctionName: config.name },
      });
      return {
        aucNum,
        name: config.name,
        count: 0,
        changedItemsCount: 0,
      };
    }

    crawlingStatus.updateWithId[aucNum] = true;
    const startTime = Date.now();
    console.log(`[${config.name}] Starting updateWithId for ${itemIds.length} items`);

    try {
      let updates = await config.crawler.crawlUpdateWithIds(itemIds);
      if (!updates) updates = [];

      const changedItems = updates.filter((newItem) => {
        const originalItem = originalItems[newItem.item_id];
        if (!originalItem) {
          return false;
        }

        let dateChanged = false;
        if (newItem.scheduled_date) {
          const newDate = new Date(newItem.scheduled_date);
          const originalDate = new Date(originalItem.scheduled_date);
          dateChanged = newDate.getTime() !== originalDate.getTime();
        }

        let priceChanged = false;
        if (newItem.starting_price) {
          const newPrice = parseFloat(newItem.starting_price) || 0;
          const originalPrice = parseFloat(originalItem.starting_price) || 0;
          priceChanged = Math.abs(newPrice - originalPrice) > 0.01;
        }

        return dateChanged || priceChanged;
      });

      if (changedItems.length > 0) {
        console.log(`[${config.name}] Found ${changedItems.length} changed items`);
        await DBManager.updateItems(changedItems, "crawled_items");
        await processChangedBids(changedItems);
        notifyClientsOfChanges(changedItems);
      }

      const executionTime = Date.now() - startTime;
      console.log(
        `[${config.name}] UpdateWithId completed in ${formatExecutionTime(
          executionTime,
        )}`,
      );

      await logCrawlAction({
        actionType: "update",
        auctionNum: Number(aucNum),
        auctionName: config.name,
        itemId: itemIds.length === 1 ? itemIds[0] : null,
        sourceType: detectSourceType(source),
        source,
        endpoint,
        itemCount: updates.length,
        success: true,
        message: `[${config.name}] updateWithId completed`,
        meta: {
          aucNum: Number(aucNum),
          auctionName: config.name,
          changedItemsCount: changedItems.length,
        },
      });

      return {
        aucNum,
        name: config.name,
        count: updates.length,
        changedItemsCount: changedItems.length,
        executionTime: formatExecutionTime(executionTime),
      };
    } catch (error) {
      console.error(`[${config.name}] UpdateWithId failed:`, error);
      await logCrawlAction({
        actionType: "update",
        auctionNum: Number(aucNum),
        auctionName: config.name,
        sourceType: detectSourceType(source),
        source,
        endpoint,
        itemCount: 0,
        success: false,
        errorMessage: error.message,
        message: `[${config.name}] updateWithId failed`,
        meta: { aucNum: Number(aucNum), auctionName: config.name },
      });
      throw error;
    } finally {
      crawlingStatus.updateWithId[aucNum] = false;
    }
  };
}

module.exports = {
  createCrawlUpdateForAuction,
  createCrawlUpdateWithIdForAuction,
};
