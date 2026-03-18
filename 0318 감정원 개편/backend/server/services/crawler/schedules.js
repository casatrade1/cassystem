async function scheduleCrawling({
  cron,
  getAdminSettings,
  crawlAll,
  crawlAllValues,
  crawlAllInvoices,
  timezone = "Asia/Seoul",
}) {
  const settings = await getAdminSettings();

  console.log(`Crawling schedule: ${settings.crawlSchedule}`);

  if (settings && settings.crawlSchedule) {
    const [hours, minutes] = settings.crawlSchedule.split(":");
    cron.schedule(
      `${minutes} ${hours} * * *`,
      async () => {
        console.log("Running scheduled crawling task");
        try {
          await crawlAll();

          console.log("Running value crawling");
          await crawlAllValues();

          console.log("Running invoice crawling");
          await crawlAllInvoices();

          console.log("Scheduled crawling completed successfully");
        } catch (error) {
          console.error("Scheduled crawling error:", error);
        }
      },
      {
        scheduled: true,
        timezone,
      },
    );
  }
}

function scheduleUpdateCrawling({
  auctionConfig,
  updateSchedulers,
  crawlUpdateForAuction,
  isGlobalCrawlingActive,
}) {
  const scheduleUpdateCrawlingForAuction = (aucNum) => {
    const config = auctionConfig[aucNum];
    const scheduler = updateSchedulers[aucNum];

    if (!config || !scheduler || config.updateInterval === 0) {
      console.log(`Update crawling disabled for auction ${aucNum}`);
      return null;
    }

    let timeoutId;

    const runUpdateCrawl = async () => {
      console.log(
        `[${config.name}] Running update crawl (interval: ${
          scheduler.getStatus().current
        }s)`,
      );

      try {
        if (!isGlobalCrawlingActive()) {
          const result = await crawlUpdateForAuction(aucNum);

          if (result) {
            const nextInterval = scheduler.next(result.changedItemsCount);
            console.log(
              `[${config.name}] Completed - changed: ${result.changedItemsCount}, next: ${nextInterval}s`,
            );
            timeoutId = setTimeout(runUpdateCrawl, nextInterval * 1000);
          } else {
            timeoutId = setTimeout(runUpdateCrawl, scheduler.base * 1000);
          }
        } else {
          console.log(`[${config.name}] Skipped - global crawling active`);
          timeoutId = setTimeout(runUpdateCrawl, scheduler.current * 1000);
        }
      } catch (error) {
        console.error(`[${config.name}] Error:`, error.message);
        timeoutId = setTimeout(runUpdateCrawl, scheduler.base * 1000);
      }
    };

    timeoutId = setTimeout(runUpdateCrawl, scheduler.base * 1000);

    return () => clearTimeout(timeoutId);
  };

  const cancelFunctions = [];

  Object.keys(auctionConfig).forEach((aucNum) => {
    if (auctionConfig[aucNum].enabled) {
      const cancelFn = scheduleUpdateCrawlingForAuction(parseInt(aucNum));
      if (cancelFn) {
        cancelFunctions.push(cancelFn);
      }
    }
  });

  return () => {
    cancelFunctions.forEach((fn) => fn());
  };
}

function scheduleUpdateCrawlingWithId({
  auctionConfig,
  updateWithIdSchedulers,
  pool,
  crawlUpdateWithIdForAuction,
  isGlobalCrawlingActive,
}) {
  const scheduleUpdateCrawlingWithIdForAuction = (aucNum) => {
    const config = auctionConfig[aucNum];
    const scheduler = updateWithIdSchedulers[aucNum];

    if (!config || !scheduler || config.updateWithIdInterval === 0) {
      console.log(`UpdateWithId crawling disabled for auction ${aucNum}`);
      return null;
    }

    let timeoutId;

    const runUpdateCrawlWithId = async () => {
      console.log(
        `[${config.name}] Running updateWithId (interval: ${
          scheduler.getStatus().current
        }s)`,
      );

      try {
        if (!isGlobalCrawlingActive()) {
          const [activeBids] = await pool.query(
            `SELECT DISTINCT db.item_id, ci.scheduled_date, ci.starting_price
           FROM direct_bids db
           JOIN crawled_items ci ON db.item_id = ci.item_id
           WHERE ci.bid_type = 'direct' 
             AND ci.auc_num = ?
             AND db.status = 'active'
             AND ci.scheduled_date >= DATE_SUB(NOW(), INTERVAL 10 HOUR)`,
            [aucNum],
          );

          if (activeBids.length > 0) {
            const itemIds = activeBids.map((bid) => bid.item_id);
            const originalItems = {};
            activeBids.forEach((bid) => {
              originalItems[bid.item_id] = {
                item_id: bid.item_id,
                scheduled_date: bid.scheduled_date,
                starting_price: bid.starting_price,
              };
            });

            const result = await crawlUpdateWithIdForAuction(
              aucNum,
              itemIds,
              originalItems,
            );

            if (result) {
              const nextInterval = scheduler.next(result.changedItemsCount);
              console.log(
                `[${config.name}] Completed - changed: ${result.changedItemsCount}, next: ${nextInterval}s`,
              );
              timeoutId = setTimeout(runUpdateCrawlWithId, nextInterval * 1000);
            } else {
              timeoutId = setTimeout(
                runUpdateCrawlWithId,
                scheduler.base * 1000,
              );
            }
          } else {
            const nextInterval = scheduler.next(0);
            timeoutId = setTimeout(runUpdateCrawlWithId, nextInterval * 1000);
          }
        } else {
          console.log(`[${config.name}] Skipped - global crawling active`);
          timeoutId = setTimeout(
            runUpdateCrawlWithId,
            scheduler.current * 1000,
          );
        }
      } catch (error) {
        console.error(`[${config.name}] Error:`, error.message);
        timeoutId = setTimeout(runUpdateCrawlWithId, scheduler.base * 1000);
      }
    };

    timeoutId = setTimeout(runUpdateCrawlWithId, scheduler.base * 1000);

    return () => clearTimeout(timeoutId);
  };

  const cancelFunctions = [];

  Object.keys(auctionConfig).forEach((aucNum) => {
    if (auctionConfig[aucNum].enabled) {
      const cancelFn = scheduleUpdateCrawlingWithIdForAuction(parseInt(aucNum));
      if (cancelFn) {
        cancelFunctions.push(cancelFn);
      }
    }
  });

  return () => {
    cancelFunctions.forEach((fn) => fn());
  };
}

module.exports = {
  scheduleCrawling,
  scheduleUpdateCrawling,
  scheduleUpdateCrawlingWithId,
};

