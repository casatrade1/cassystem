function createCrawlAllValues({
  pool,
  DBManager,
  processImagesInChunks,
  processBidsAfterCrawl,
  reindexElasticsearch,
  formatExecutionTime,
  valueCrawlers,
  getIsValueCrawling,
  setIsValueCrawling,
}) {
  async function processChunk(crawler, chunk, existingIds, options) {
    const { folderName, priority, cropType, tableName } = options;

    console.log(`\n=== Processing chunk ${chunk.startPage}-${chunk.endPage} ===`);
    if (chunk.categoryId) {
      console.log(`Category: ${chunk.categoryId}`);
    } else if (chunk.eventId) {
      console.log(`Event: ${chunk.eventId} (${chunk.eventTitle})`);
    } else if (chunk.bidType) {
      console.log(`Bid Type: ${chunk.bidType}`);
    }

    try {
      const items = await crawler.crawlChunkPages(chunk, existingIds);

      if (items.length === 0) {
        console.log("No items in chunk, skipping");
        return 0;
      }

      console.log(`Crawled ${items.length} items`);

      const itemsWithLocalImages = await processImagesInChunks(
        items,
        folderName,
        priority,
        cropType,
      );

      console.log(`Processed images for ${itemsWithLocalImages.length} items`);

      await DBManager.saveItems(itemsWithLocalImages, tableName);
      console.log("Saved to DB");

      const itemCount = itemsWithLocalImages.length;
      items.length = 0;
      itemsWithLocalImages.length = 0;

      return itemCount;
    } catch (error) {
      console.error(`Chunk processing failed:`, error.message);
      return 0;
    }
  }

  return async function crawlAllValues(options = {}) {
    const { aucNums = [], months = [] } = options;

    const runAll = aucNums.length === 0;

    const runEcoAuc = runAll || aucNums.includes(1);
    const runBrandAuc = runAll || aucNums.includes(2);
    const runStarAuc = runAll || aucNums.includes(3);
    const runMekikiAuc = runAll || aucNums.includes(4);

    const monthsMap = {
      1: 1,
      2: 1,
      3: 1,
      4: 1,
    };

    if (aucNums.length > 0 && months.length > 0) {
      for (let i = 0; i < Math.min(aucNums.length, months.length); i++) {
        monthsMap[aucNums[i]] = months[i];
      }
    }

    if (getIsValueCrawling()) {
      throw new Error("Value crawling already in progress");
    }

    try {
      setIsValueCrawling(true);
      const startTime = Date.now();

      console.log("Starting value crawling with options:", {
        aucNums: aucNums.length > 0 ? aucNums : "all",
        months: monthsMap,
        runEcoAuc,
        runBrandAuc,
        runStarAuc,
        runMekikiAuc,
      });

      const [existingItems] = await pool.query(
        "SELECT item_id, auc_num FROM values_items",
      );

      const existingIdsByAuction = {
        1: new Set(
          existingItems
            .filter((item) => item.auc_num == 1)
            .map((item) => item.item_id),
        ),
        2: new Set(
          existingItems
            .filter((item) => item.auc_num == 2)
            .map((item) => item.item_id),
        ),
        3: new Set(
          existingItems
            .filter((item) => item.auc_num == 3)
            .map((item) => item.item_id),
        ),
        4: new Set(
          existingItems
            .filter((item) => item.auc_num == 4)
            .map((item) => item.item_id),
        ),
      };

      const crawlerConfigs = [
        {
          enabled: runEcoAuc,
          aucNum: 1,
          name: "EcoAuc",
          crawler: valueCrawlers.ecoAucValueCrawler,
          months: monthsMap[1],
          folderName: "values",
          priority: 3,
          cropType: null,
          existingIds: existingIdsByAuction[1],
        },
        {
          enabled: runBrandAuc,
          aucNum: 2,
          name: "BrandAuc",
          crawler: valueCrawlers.brandAucValueCrawler,
          months: monthsMap[2],
          folderName: "values",
          priority: 3,
          cropType: "brand",
          existingIds: existingIdsByAuction[2],
        },
        {
          enabled: runStarAuc,
          aucNum: 3,
          name: "StarAuc",
          crawler: valueCrawlers.starAucValueCrawler,
          months: monthsMap[3],
          folderName: "values",
          priority: 3,
          cropType: null,
          existingIds: existingIdsByAuction[3],
        },
        {
          enabled: runMekikiAuc,
          aucNum: 4,
          name: "MekikiAuc",
          crawler: valueCrawlers.mekikiAucValueCrawler,
          months: monthsMap[4],
          folderName: "values",
          priority: 3,
          cropType: null,
          existingIds: existingIdsByAuction[4],
        },
      ];

      const results = {};

      for (const config of crawlerConfigs) {
        if (!config.enabled) {
          results[config.name] = 0;
          continue;
        }

        console.log(`\n${"=".repeat(60)}`);
        console.log(
          `Starting ${config.name} value crawler for ${config.months} months`,
        );
        console.log("=".repeat(60));

        try {
          const metadata = await config.crawler.getStreamingMetadata(
            config.months,
          );
          console.log(`Total chunks to process: ${metadata.totalChunks}`);

          let processedChunks = 0;
          let totalItems = 0;

          for (const chunk of metadata.chunks) {
            processedChunks++;
            console.log(
              `\n[${processedChunks}/${metadata.totalChunks}] Processing chunk...`,
            );

            const chunkItems = await processChunk(
              config.crawler,
              chunk,
              config.existingIds,
              {
                folderName: config.folderName,
                priority: config.priority,
                cropType: config.cropType,
                tableName: "values_items",
              },
            );

            totalItems += chunkItems;
          }

          results[config.name] = totalItems;
          console.log(
            `\n${config.name} completed: ${totalItems} items processed`,
          );
        } catch (error) {
          console.error(`${config.name} crawling failed:`, error.message);
          results[config.name] = 0;
        }
      }

      console.log("\n=== Finalizing value crawling ===");
      await DBManager.cleanupOldValueItems(999);
      await processBidsAfterCrawl();
      console.log("Cleanup completed");

      const endTime = Date.now();
      const totalCount = Object.values(results).reduce(
        (sum, count) => sum + count,
        0,
      );

      console.log(
        `\nValue crawling completed in ${formatExecutionTime(
          endTime - startTime,
        )}`,
      );

      await reindexElasticsearch("values_items");

      return {
        settings: {
          aucNums: aucNums.length > 0 ? aucNums : [1, 2, 3, 4],
          months: monthsMap,
        },
        results: {
          ecoAucCount: results.EcoAuc || 0,
          brandAucCount: results.BrandAuc || 0,
          starAucCount: results.StarAuc || 0,
          mekikiAucCount: results.MekikiAuc || 0,
          totalCount: totalCount,
        },
      };
    } catch (error) {
      console.error("Value crawling failed:", error);
      throw error;
    } finally {
      setIsValueCrawling(false);
    }
  };
}

module.exports = { createCrawlAllValues };
