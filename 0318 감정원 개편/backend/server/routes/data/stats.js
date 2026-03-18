const express = require("express");
const router = express.Router();

const {
  pool,
  STATS_CACHE_DURATION,
  cache,
  isCacheValid,
  updateCache,
  buildBaseFilterConditions,
  normalizeRank,
} = require("./shared");

// ===== 통계와 함께 브랜드 조회 =====
router.get("/brands-with-count", async (req, res) => {
  const { recommend = "false" } = req.query;
  const isRecommendOnly = recommend === "true";

  try {
    const cacheKey = isRecommendOnly
      ? cache.filters.recommend.brands
      : cache.filters.withStats.brands;

    if (isCacheValid(cacheKey, STATS_CACHE_DURATION)) {
      return res.json(cacheKey.data);
    }

    const { conditions, queryParams } =
      await buildBaseFilterConditions(isRecommendOnly);

    const [results] = await pool.query(
      `SELECT ci.brand, COUNT(*) as count
       FROM crawled_items ci
       WHERE ${conditions.join(" AND ")}
       GROUP BY ci.brand
       ORDER BY count DESC, ci.brand ASC`,
      queryParams,
    );

    updateCache(cacheKey, results);
    res.json(results);
  } catch (error) {
    console.error("Error fetching brands with count:", error);
    res.status(500).json({ message: "Error fetching brands with count" });
  }
});

// ===== 경매 타입 조회 =====
router.get("/auction-types", async (req, res) => {
  const { recommend = "false" } = req.query;
  const isRecommendOnly = recommend === "true";

  try {
    const cacheKey = isRecommendOnly
      ? cache.filters.recommend.auctionTypes
      : cache.filters.withStats.auctionTypes;

    if (isCacheValid(cacheKey, STATS_CACHE_DURATION)) {
      return res.json(cacheKey.data);
    }

    const { conditions, queryParams } =
      await buildBaseFilterConditions(isRecommendOnly);

    const [results] = await pool.query(
      `SELECT ci.bid_type, COUNT(*) as count
       FROM crawled_items ci
       WHERE ${conditions.join(" AND ")} AND ci.bid_type IS NOT NULL
       GROUP BY ci.bid_type
       ORDER BY count DESC`,
      queryParams,
    );

    updateCache(cacheKey, results);
    res.json(results);
  } catch (error) {
    console.error("Error fetching auction types:", error);
    res.status(500).json({ message: "Error fetching auction types" });
  }
});

// ===== 통계와 함께 날짜 조회 =====
router.get("/scheduled-dates-with-count", async (req, res) => {
  const { recommend = "false" } = req.query;
  const isRecommendOnly = recommend === "true";

  try {
    const cacheKey = isRecommendOnly
      ? cache.filters.recommend.dates
      : cache.filters.withStats.dates;

    if (isCacheValid(cacheKey, STATS_CACHE_DURATION)) {
      return res.json(cacheKey.data);
    }

    const { conditions, queryParams } =
      await buildBaseFilterConditions(isRecommendOnly);

    const [results] = await pool.query(
      `SELECT DATE(ci.scheduled_date) as Date, COUNT(*) as count
       FROM crawled_items ci
       WHERE ${conditions.join(" AND ")}
       GROUP BY DATE(ci.scheduled_date)
       ORDER BY Date ASC`,
      queryParams,
    );

    updateCache(cacheKey, results);
    res.json(results);
  } catch (error) {
    console.error("Error fetching scheduled dates with count:", error);
    res
      .status(500)
      .json({ message: "Error fetching scheduled dates with count" });
  }
});

// ===== 경매번호 조회 =====
router.get("/auc-nums", async (req, res) => {
  const { recommend = "false" } = req.query;
  const isRecommendOnly = recommend === "true";

  try {
    const cacheKey = isRecommendOnly
      ? cache.filters.recommend.aucNums
      : cache.filters.withStats.aucNums;

    if (isCacheValid(cacheKey, STATS_CACHE_DURATION)) {
      return res.json(cacheKey.data);
    }

    const { conditions, queryParams } =
      await buildBaseFilterConditions(isRecommendOnly);

    const [results] = await pool.query(
      `SELECT ci.auc_num, COUNT(*) as count
       FROM crawled_items ci
       WHERE ${conditions.join(" AND ")} AND ci.auc_num IS NOT NULL
       GROUP BY ci.auc_num
       ORDER BY ci.auc_num ASC`,
      queryParams,
    );

    updateCache(cacheKey, results);
    res.json(results);
  } catch (error) {
    console.error("Error fetching auction numbers:", error);
    res.status(500).json({ message: "Error fetching auction numbers" });
  }
});

// ===== 등급 조회 =====
router.get("/ranks", async (req, res) => {
  const { recommend = "false" } = req.query;
  const isRecommendOnly = recommend === "true";

  try {
    const cacheKey = isRecommendOnly
      ? cache.filters.recommend.ranks
      : cache.filters.withStats.ranks;

    if (isCacheValid(cacheKey, STATS_CACHE_DURATION)) {
      return res.json(cacheKey.data);
    }

    const { conditions, queryParams } =
      await buildBaseFilterConditions(isRecommendOnly);

    const [results] = await pool.query(
      `SELECT TRIM(ci.rank) as rank, COUNT(*) as count
       FROM crawled_items ci
       WHERE ${conditions.join(" AND ")}
       GROUP BY TRIM(ci.rank)
       ORDER BY FIELD(TRIM(ci.rank), 'N', 'S', 'SA', 'A', 'AB', 'B', 'BC', 'C', 'D', 'E', 'F')`,
      queryParams,
    );

    const normalizedResults = results.map((result) => ({
      rank: normalizeRank(result.rank),
      count: result.count,
    }));

    updateCache(cacheKey, normalizedResults);
    res.json(normalizedResults);
  } catch (error) {
    console.error("Error fetching ranks:", error);
    res.status(500).json({ message: "Error fetching ranks" });
  }
});

module.exports = router;

