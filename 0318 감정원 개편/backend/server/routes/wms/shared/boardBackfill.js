const { backfillCompletedWmsItemsByBidStatus } = require("../../../utils/wms-bid-sync");
const { pool } = require("./db");

const BOARD_BACKFILL_INTERVAL_MS = 60 * 1000;
let boardBackfillRunning = false;
let boardBackfillLastRunAt = 0;

async function triggerBoardBackfill() {
  const now = Date.now();
  if (boardBackfillRunning) return;
  if (now - boardBackfillLastRunAt < BOARD_BACKFILL_INTERVAL_MS) return;

  boardBackfillRunning = true;
  boardBackfillLastRunAt = now;
  try {
    await backfillCompletedWmsItemsByBidStatus(pool);
  } catch (error) {
    console.error("WMS board backfill error:", error.message);
  } finally {
    boardBackfillRunning = false;
  }
}

module.exports = {
  triggerBoardBackfill,
};

