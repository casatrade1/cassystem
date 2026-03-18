const { getRuntimeEnv } = require("../utils/runtimeEnv");

function start() {
  const crawlerModule = require("../routes/crawler");
  if (typeof crawlerModule.startCrawlerBackgroundJobs !== "function") {
    console.log(
      `ℹ️  Crawler jobs not available (env=${getRuntimeEnv()})`,
    );
    return;
  }
  crawlerModule.startCrawlerBackgroundJobs();
}

module.exports = { start };

