const metricsModule = require("../utils/metrics");

function startMetricsJobs() {
  metricsModule.setupMetricsJobs();
}

module.exports = {
  startMetricsJobs,
};

