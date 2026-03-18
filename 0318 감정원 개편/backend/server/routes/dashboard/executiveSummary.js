const express = require("express");
const router = express.Router();

const { pool, isAdmin, getNextKstMidnightTimestamp } = require("./shared");
const { getExecutiveSummary } = require("../../services/dashboard/getExecutiveSummary");

let executiveSummaryCache = {
  data: null,
  expiresAt: 0,
};
let executiveSummaryInFlight = null;

// CEO 대시보드 요약 (완료 매출/VIP/이탈위험)
router.get("/executive-summary", isAdmin, async (req, res) => {
  const now = Date.now();
  if (executiveSummaryCache.data && executiveSummaryCache.expiresAt > now) {
    return res.status(200).json(executiveSummaryCache.data);
  }

  if (executiveSummaryInFlight) {
    try {
      await executiveSummaryInFlight;
    } catch (_) {
      // ignore and try rebuilding below
    }
    if (
      executiveSummaryCache.data &&
      executiveSummaryCache.expiresAt > Date.now()
    ) {
      return res.status(200).json(executiveSummaryCache.data);
    }
  }

  let releaseInFlight = null;
  executiveSummaryInFlight = new Promise((resolve) => {
    releaseInFlight = resolve;
  });

  try {
    const { payload, expiresAt } = await getExecutiveSummary({
      pool,
      getNextKstMidnightTimestamp,
    });

    executiveSummaryCache = {
      data: payload,
      expiresAt,
    };

    res.status(200).json(payload);
  } catch (err) {
    console.error("Error fetching executive summary:", err);
    if (executiveSummaryCache.data) {
      return res.status(200).json(executiveSummaryCache.data);
    }
    res.status(500).json({ message: "Error fetching executive summary" });
  } finally {
    if (typeof releaseInFlight === "function") {
      releaseInFlight();
    }
    executiveSummaryInFlight = null;
  }
});

module.exports = router;
