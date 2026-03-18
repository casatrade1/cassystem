const { startExpiredSchedulers } = require("../utils/dataUtils");
const { areBackgroundJobsEnabled, getRuntimeEnv } = require("../utils/runtimeEnv");
const { initializeElasticsearch } = require("./elasticsearchInit");
const { startBackgroundJobs } = require("./index");

function startStartupJobs({ port }) {
  const runtimeEnv = getRuntimeEnv();

  console.log(`✓ Server is running on port ${port}`);
  console.log(`✓ Frontend URL for QR/Links: ${process.env.FRONTEND_URL}`);

  if (areBackgroundJobsEnabled()) {
    startExpiredSchedulers();
  } else {
    console.log(
      `ℹ️  Background jobs disabled (env=${runtimeEnv}) - expired sync schedulers are disabled`,
    );
  }

  initializeElasticsearch().catch((error) => {
    console.error("✗ Elasticsearch background init failed:", error.message);
  });

  startBackgroundJobs();
}

module.exports = {
  startStartupJobs,
};

