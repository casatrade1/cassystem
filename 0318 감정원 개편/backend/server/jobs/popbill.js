const cron = require("node-cron");

function start() {
  const popbillRouter = require("../routes/popbill");
  const autoCheckPayments = popbillRouter?.autoCheckPayments;

  if (typeof autoCheckPayments !== "function") {
    console.log("ℹ️  Popbill auto-check not available (missing export)");
    return;
  }

  // ===== Cron: 입금 자동 확인 (10분마다) =====
  cron.schedule("*/10 * * * *", () => autoCheckPayments("deposit"));

  // ===== Cron: 정산 자동 확인 (10분마다) =====
  cron.schedule("*/10 * * * *", () => autoCheckPayments("settlement"));

  console.log("✅ 팝빌 자동확인 Cron 시작 (10분마다: 입금/정산)");
}

module.exports = { start };

