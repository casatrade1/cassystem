const { areBackgroundJobsEnabled, getRuntimeEnv } = require("../utils/runtimeEnv");

function startBackgroundJobs() {
  if (!areBackgroundJobsEnabled()) {
    console.log(`ℹ️  Background jobs disabled (env=${getRuntimeEnv()})`);
    return;
  }

  // Keep start order explicit for easier debugging.
  require("./crawler").start();
  require("./deposits").start();
  require("./popbill").start();
  require("./message").start();
  require("./directBidsAutoSubmit").start();
}

module.exports = {
  startBackgroundJobs,
};

