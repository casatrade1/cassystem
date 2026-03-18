const dotenv = require("dotenv");
dotenv.config();

const { pool } = require("../../utils/DB");
const esManager = require("../../utils/elasticsearch");
const { processItem } = require("../../utils/processItem");
const {
  getExchangeRate,
  getCachedExchangeRate,
} = require("../../utils/exchange-rate");

let pLimit;
(async () => {
  pLimit = (await import("p-limit")).default;
})();

// ===== 캐싱 관련 설정 =====
const STATS_CACHE_DURATION = 10 * 60 * 1000; // 통계 캐시: 10분

const cache = {
  filters: {
    withStats: {
      brands: { data: null, lastFetched: null },
      dates: { data: null, lastFetched: null },
      aucNums: { data: null, lastFetched: null },
      ranks: { data: null, lastFetched: null },
      auctionTypes: { data: null, lastFetched: null },
    },
    // 추천 아이템만 대상으로 한 필터 캐시
    recommend: {
      brands: { data: null, lastFetched: null },
      dates: { data: null, lastFetched: null },
      aucNums: { data: null, lastFetched: null },
      ranks: { data: null, lastFetched: null },
      auctionTypes: { data: null, lastFetched: null },
    },
  },
};

// ===== 캐시 헬퍼 함수들 =====
function isCacheValid(cacheItem, duration) {
  const currentTime = new Date().getTime();

  return (
    cacheItem.data !== null &&
    cacheItem.lastFetched !== null &&
    currentTime - cacheItem.lastFetched < duration
  );
}

function updateCache(cacheItem, data) {
  cacheItem.data = data;
  cacheItem.lastFetched = new Date().getTime();
}

// ===== 기본 필터 조건 (단순화) =====
async function buildBaseFilterConditions(isRecommendOnly = false) {
  const conditions = ["ci.is_enabled = 1", "ci.auc_num != 3"];
  const queryParams = [];

  if (isRecommendOnly) {
    conditions.push("ci.recommend >= 1");
  }

  return { conditions, queryParams };
}

// rank 정규화 함수 추가 (파일 상단에)
function normalizeRank(rank) {
  if (!rank) return rank;

  // 전각 → 반각 변환
  const fullToHalf = rank
    .toString()
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (s) {
      return String.fromCharCode(s.charCodeAt(0) - 0xfee0);
    })
    .trim();

  return fullToHalf;
}

function getPLimit() {
  return pLimit;
}

module.exports = {
  pool,
  esManager,
  processItem,
  getExchangeRate,
  getCachedExchangeRate,
  getPLimit,
  STATS_CACHE_DURATION,
  cache,
  isCacheValid,
  updateCache,
  buildBaseFilterConditions,
  normalizeRank,
};

