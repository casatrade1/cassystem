const { pool } = require("../../utils/DB");
const esManager = require("../../utils/elasticsearch");
const { processItem } = require("../../utils/processItem");

let pLimit;
(async () => {
  pLimit = (await import("p-limit")).default;
})();

// ===== 캐싱 관련 설정 =====
const CACHE_DURATION = 60 * 60 * 1000;

const cache = {
  filters: {
    lists: {
      brands: { data: null, lastFetched: null },
      categories: { data: null, lastFetched: null },
    },
    withStats: {
      brands: { data: null, lastFetched: null },
      dates: { data: null, lastFetched: null },
      aucNums: { data: null, lastFetched: null },
      ranks: { data: null, lastFetched: null },
    },
  },
};

function isCacheValid(cacheItem) {
  const currentTime = new Date().getTime();
  return (
    cacheItem.data !== null &&
    cacheItem.lastFetched !== null &&
    currentTime - cacheItem.lastFetched < CACHE_DURATION
  );
}

function updateCache(cacheItem, data) {
  cacheItem.data = data;
  cacheItem.lastFetched = new Date().getTime();
}

function invalidateCache(type, subType = null) {
  if (type === "all") {
    Object.keys(cache.filters).forEach((category) => {
      Object.keys(cache.filters[category]).forEach((item) => {
        cache.filters[category][item].data = null;
        cache.filters[category][item].lastFetched = null;
      });
    });
  } else if (type === "filters") {
    if (subType === null) {
      Object.keys(cache.filters).forEach((category) => {
        Object.keys(cache.filters[category]).forEach((item) => {
          cache.filters[category][item].data = null;
          cache.filters[category][item].lastFetched = null;
        });
      });
    } else if (cache.filters.lists[subType]) {
      cache.filters.lists[subType].data = null;
      cache.filters.lists[subType].lastFetched = null;

      if (cache.filters.withStats[subType]) {
        cache.filters.withStats[subType].data = null;
        cache.filters.withStats[subType].lastFetched = null;
      }
    } else if (cache.filters.withStats[subType]) {
      cache.filters.withStats[subType].data = null;
      cache.filters.withStats[subType].lastFetched = null;
    }
  }
}

function getPLimit() {
  return pLimit;
}

module.exports = {
  pool,
  esManager,
  processItem,
  getPLimit,
  cache,
  isCacheValid,
  updateCache,
  invalidateCache,
};

