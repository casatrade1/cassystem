function createAuctionConfig({ crawlers, env }) {
  return {
    1: {
      name: "EcoAuc",
      crawler: crawlers.ecoAucCrawler,
      valueCrawler: crawlers.ecoAucValueCrawler,
      enabled: true,
      updateInterval: parseInt(env.UPDATE_INTERVAL, 10) || 40,
      updateWithIdInterval: parseInt(env.UPDATE_INTERVAL_ID, 10) || 10,
    },
    2: {
      name: "BrandAuc",
      crawler: crawlers.brandAucCrawler,
      valueCrawler: crawlers.brandAucValueCrawler,
      enabled: true,
      updateInterval: parseInt(env.UPDATE_INTERVAL, 10) || 40,
      updateWithIdInterval: parseInt(env.UPDATE_INTERVAL_ID, 10) || 10,
    },
    3: {
      name: "StarAuc",
      crawler: crawlers.starAucCrawler,
      valueCrawler: crawlers.starAucValueCrawler,
      enabled: false,
      updateInterval: parseInt(env.UPDATE_INTERVAL, 10) || 40,
      updateWithIdInterval: parseInt(env.UPDATE_INTERVAL_ID, 10) || 10,
    },
    4: {
      name: "MekikiAuc",
      crawler: crawlers.mekikiAucCrawler,
      valueCrawler: crawlers.mekikiAucValueCrawler,
      enabled: true,
      updateInterval: 0,
      updateWithIdInterval: 0,
    },
    5: {
      name: "PenguinAuc",
      crawler: crawlers.penguinAucCrawler,
      valueCrawler: null,
      enabled: true,
      updateInterval: parseInt(env.UPDATE_INTERVAL, 10) || 40,
      updateWithIdInterval: parseInt(env.UPDATE_INTERVAL_ID, 10) || 10,
    },
  };
}

function initializeAuctionSchedulers({ auctionConfig, AdaptiveScheduler }) {
  const updateSchedulers = {};
  const updateWithIdSchedulers = {};
  const crawlingStatus = {
    update: {},
    updateWithId: {},
  };

  Object.entries(auctionConfig).forEach(([aucNum, config]) => {
    if (config.enabled) {
      if (config.updateInterval > 0) {
        updateSchedulers[aucNum] = new AdaptiveScheduler(config.updateInterval);
        crawlingStatus.update[aucNum] = false;
      }
      if (config.updateWithIdInterval > 0) {
        updateWithIdSchedulers[aucNum] = new AdaptiveScheduler(
          config.updateWithIdInterval,
        );
        crawlingStatus.updateWithId[aucNum] = false;
      }
    }
  });

  return { updateSchedulers, updateWithIdSchedulers, crawlingStatus };
}

module.exports = { createAuctionConfig, initializeAuctionSchedulers };

