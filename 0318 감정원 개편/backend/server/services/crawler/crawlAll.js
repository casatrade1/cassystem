const {
  logCrawlAction,
  getCrawlerSourceInfo,
  detectSourceType,
} = require("../../utils/crawlLogger");

function createCrawlAll({
  pool,
  auctionConfig,
  DBManager,
  syncAllData,
  reindexElasticsearch,
  loginAll,
  getIsCrawling,
  setIsCrawling,
}) {
  return async function crawlAll() {
    if (getIsCrawling()) {
      throw new Error("already crawling");
    }

    try {
      const [existingItems] = await pool.query(
        "SELECT item_id, auc_num FROM crawled_items",
      );

      const existingIdsByAuction = {};
      Object.keys(auctionConfig).forEach((aucNum) => {
        existingIdsByAuction[aucNum] = new Set(
          existingItems
            .filter((item) => item.auc_num == aucNum)
            .map((item) => item.item_id),
        );
      });

      setIsCrawling(true);

      const allItems = [];
      for (const [aucNum, config] of Object.entries(auctionConfig)) {
        if (config.enabled && config.crawler) {
          const { source, endpoint } = getCrawlerSourceInfo(config.crawler);
          try {
            const items = await config.crawler.crawlAllItems(
              existingIdsByAuction[aucNum],
            );
            const itemCount = Array.isArray(items) ? items.length : 0;
            if (items && items.length > 0) {
              allItems.push(...items);
            }
            await logCrawlAction({
              actionType: "collect",
              auctionNum: Number(aucNum),
              auctionName: config.name,
              itemId: itemCount === 1 ? items[0]?.item_id : null,
              sourceType: detectSourceType(source),
              source,
              endpoint,
              itemCount,
              success: true,
              message: `[${config.name}] collect completed`,
              meta: { aucNum: Number(aucNum), auctionName: config.name },
            });
          } catch (error) {
            console.error(`[${config.name}] Crawl failed:`, error);
            await logCrawlAction({
              actionType: "collect",
              auctionNum: Number(aucNum),
              auctionName: config.name,
              sourceType: detectSourceType(source),
              source,
              endpoint,
              itemCount: 0,
              success: false,
              errorMessage: error.message,
              message: `[${config.name}] collect failed`,
              meta: { aucNum: Number(aucNum), auctionName: config.name },
            });
          }
        }
      }

      await DBManager.saveItems(allItems, "crawled_items");

      const itemsToUpdate = allItems.filter((item) => !item.title && item.item_id);
      if (itemsToUpdate.length > 0) {
        await DBManager.updateItems(itemsToUpdate, "crawled_items");
      }

      // Do not delete missing items from crawled_items.
      // Crawl misses/transient source issues must not remove existing records.
      await DBManager.cleanupUnusedImages("products");
      await syncAllData();

      await reindexElasticsearch("crawled_items");
    } finally {
      setIsCrawling(false);
      await loginAll();
    }
  };
}

module.exports = { createCrawlAll };
