const cron = require("node-cron");

function start() {
  const message = require("../utils/message");
  const sendDailyWinningNotifications = message?.sendDailyWinningNotifications;
  const sendDailyFinalBidReminders = message?.sendDailyFinalBidReminders;

  if (
    typeof sendDailyWinningNotifications !== "function" ||
    typeof sendDailyFinalBidReminders !== "function"
  ) {
    console.log("ℹ️  Message cron not available (missing export)");
    return;
  }

  // 평일(월-금) 16시에 실행
  cron.schedule("0 16 * * 1-5", async () => {
    console.log("Starting daily winning notifications...");
    await sendDailyWinningNotifications();
  });

  // 매일 18시에 실행
  cron.schedule("0 18 * * *", async () => {
    console.log("Starting daily final bid reminders...");
    await sendDailyFinalBidReminders();
  });

  console.log("✅ Message Cron started (16:00 weekdays, 18:00 daily)");
}

module.exports = { start };

