const cron = require("node-cron");
const dotenv = require("dotenv");

const {
  ecoAucCrawler,
  ecoAucValueCrawler,
  brandAucCrawler,
  brandAucValueCrawler,
  starAucCrawler,
  starAucValueCrawler,
  mekikiAucCrawler,
  mekikiAucValueCrawler,
  penguinAucCrawler,
} = require("../../crawlers/index");

const DBManager = require("../../utils/DBManager");
const { pool } = require("../../utils/DB");
const { getAdminSettings } = require("../../utils/adminDB");
const { syncAllData } = require("../../utils/dataUtils");
const { sendHigherBidAlerts } = require("../../utils/message");
const { processImagesInChunks } = require("../../utils/processImage");
const esManager = require("../../utils/elasticsearch");
const {
  refundDeposit,
  refundLimit,
  getBidDeductAmount,
} = require("../../utils/deposit");
const { isAdminUser } = require("../../utils/adminAuth");

const { notifyClientsOfChanges } = require("./socket");

const { AdaptiveScheduler } = require("../../services/crawler/adaptiveScheduler");
const {
  createAuctionConfig,
  initializeAuctionSchedulers,
} = require("../../services/crawler/config");
const { loginAll } = require("../../services/crawler/login");
const { reindexElasticsearch } = require("../../services/crawler/reindexElasticsearch");
const {
  scheduleCrawling,
  scheduleUpdateCrawling,
  scheduleUpdateCrawlingWithId,
} = require("../../services/crawler/schedules");
const { createCrawlAll } = require("../../services/crawler/crawlAll");
const { createCrawlAllInvoices } = require("../../services/crawler/crawlInvoices");
const { createCrawlAllValues } = require("../../services/crawler/valueCrawl");
const {
  processChangedBids: processChangedBidsService,
} = require("../../services/crawler/processChangedBids");
const {
  processBidsAfterCrawl: processBidsAfterCrawlService,
} = require("../../services/crawler/processBidsAfterCrawl");
const {
  createCrawlUpdateForAuction,
  createCrawlUpdateWithIdForAuction,
} = require("../../services/crawler/updateCrawls");
const { formatExecutionTime } = require("../../services/crawler/formatExecutionTime");
const {
  overwriteValuesFinalPriceFromLiveBids: overwriteValuesFinalPriceFromLiveBidsService,
} = require("../../services/crawler/overwriteValuesFinalPriceFromLiveBids");

dotenv.config();

// Elasticsearch 재인덱싱 배치 크기
const ES_REINDEX_BATCH_SIZE = 10000;

function createCrawlerRuntime() {
  let isCrawling = false;
  let isValueCrawling = false;
  let isUpdateCrawling = false;
  let isUpdateCrawlingWithId = false;

  const isAdmin = (req, res, next) => {
    if (isAdminUser(req.session?.user)) {
      next();
    } else {
      res.status(403).json({ message: "Access denied. Admin only." });
    }
  };

  const AUCTION_CONFIG = createAuctionConfig({
    crawlers: {
      ecoAucCrawler,
      ecoAucValueCrawler,
      brandAucCrawler,
      brandAucValueCrawler,
      starAucCrawler,
      starAucValueCrawler,
      mekikiAucCrawler,
      mekikiAucValueCrawler,
      penguinAucCrawler,
    },
    env: process.env,
  });

  const { updateSchedulers, updateWithIdSchedulers, crawlingStatus } =
    initializeAuctionSchedulers({
      auctionConfig: AUCTION_CONFIG,
      AdaptiveScheduler,
    });

  async function overwriteValuesFinalPriceFromLiveBids() {
    return overwriteValuesFinalPriceFromLiveBidsService({ pool });
  }

  async function loginAllFromConfig() {
    await loginAll(AUCTION_CONFIG);
  }

  async function reindexElasticsearchTable(tableName) {
    await reindexElasticsearch({
      esManager,
      pool,
      tableName,
      batchSize: ES_REINDEX_BATCH_SIZE,
    });
  }

  async function processBidsAfterCrawl() {
    await processBidsAfterCrawlService({
      pool,
      getBidDeductAmount,
      refundDeposit,
      refundLimit,
    });
  }

  async function processChangedBids(changedItems) {
    await processChangedBidsService({
      pool,
      changedItems,
      getBidDeductAmount,
      refundDeposit,
      refundLimit,
      sendHigherBidAlerts,
    });
  }

  const crawlAll = createCrawlAll({
    pool,
    auctionConfig: AUCTION_CONFIG,
    DBManager,
    syncAllData,
    reindexElasticsearch: reindexElasticsearchTable,
    loginAll: loginAllFromConfig,
    getIsCrawling: () => isCrawling,
    setIsCrawling: (value) => {
      isCrawling = value;
    },
  });

  const crawlAllValues = createCrawlAllValues({
    pool,
    DBManager,
    processImagesInChunks,
    processBidsAfterCrawl,
    reindexElasticsearch: reindexElasticsearchTable,
    formatExecutionTime,
    valueCrawlers: {
      ecoAucValueCrawler,
      brandAucValueCrawler,
      starAucValueCrawler,
      mekikiAucValueCrawler,
    },
    getIsValueCrawling: () => isValueCrawling,
    setIsValueCrawling: (value) => {
      isValueCrawling = value;
    },
  });

  const crawlUpdateForAuction = createCrawlUpdateForAuction({
    auctionConfig: AUCTION_CONFIG,
    pool,
    DBManager,
    crawlingStatus,
    processChangedBids,
    notifyClientsOfChanges,
    formatExecutionTime,
    isGlobalCrawlingActive: () => isCrawling || isValueCrawling,
  });

  const crawlUpdateWithIdForAuction = createCrawlUpdateWithIdForAuction({
    auctionConfig: AUCTION_CONFIG,
    DBManager,
    crawlingStatus,
    processChangedBids,
    notifyClientsOfChanges,
    formatExecutionTime,
    isGlobalCrawlingActive: () => isCrawling || isValueCrawling,
  });

  const crawlAllInvoices = createCrawlAllInvoices({
    auctionConfig: AUCTION_CONFIG,
    DBManager,
    formatExecutionTime,
  });

  function getCrawlStatusSnapshot() {
    const auctionStatuses = {};
    Object.keys(AUCTION_CONFIG).forEach((aucNum) => {
      const config = AUCTION_CONFIG[aucNum];
      auctionStatuses[aucNum] = {
        name: config.name,
        enabled: config.enabled,
        update: {
          crawling: crawlingStatus.update[aucNum] || false,
          scheduler: updateSchedulers[aucNum]?.getStatus() || null,
        },
        updateWithId: {
          crawling: crawlingStatus.updateWithId[aucNum] || false,
          scheduler: updateWithIdSchedulers[aucNum]?.getStatus() || null,
        },
      };
    });

    return {
      global: {
        isCrawling,
        isValueCrawling,
        isUpdateCrawling,
        isUpdateCrawlingWithId,
      },
      auctions: auctionStatuses,
    };
  }

  function startCrawlerBackgroundJobs() {
    console.log("Starting crawler background jobs...");

    // scheduleCrawling is async (reads admin_settings)
    scheduleCrawling({
      cron,
      getAdminSettings,
      crawlAll,
      crawlAllValues,
      crawlAllInvoices,
    }).catch((err) => {
      console.error("Crawler scheduleCrawling failed:", err?.message || err);
    });

    try {
      scheduleUpdateCrawling({
        auctionConfig: AUCTION_CONFIG,
        updateSchedulers,
        crawlUpdateForAuction,
        isGlobalCrawlingActive: () => isCrawling || isValueCrawling,
      });
    } catch (err) {
      console.error(
        "Crawler scheduleUpdateCrawling failed:",
        err?.message || err,
      );
    }

    try {
      scheduleUpdateCrawlingWithId({
        auctionConfig: AUCTION_CONFIG,
        updateWithIdSchedulers,
        pool,
        crawlUpdateWithIdForAuction,
        isGlobalCrawlingActive: () => isCrawling || isValueCrawling,
      });
    } catch (err) {
      console.error(
        "Crawler scheduleUpdateCrawlingWithId failed:",
        err?.message || err,
      );
    }

    loginAllFromConfig().catch((err) => {
      console.error("Crawler loginAll failed:", err?.message || err);
    });
  }

  return {
    startCrawlerBackgroundJobs,
    adminRoutesDeps: {
      isAdmin,
      crawlAll,
      crawlAllValues,
      crawlAllInvoices,
      getCrawlStatusSnapshot,
      overwriteValuesFinalPriceFromLiveBids,
      reindexElasticsearch: reindexElasticsearchTable,
      isGlobalBusy: () => isCrawling || isValueCrawling,
    },
  };
}

module.exports = { createCrawlerRuntime };
