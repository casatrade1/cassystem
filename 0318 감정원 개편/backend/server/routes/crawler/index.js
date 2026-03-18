const express = require("express");

const { initializeSocket, notifyClientsOfChanges } = require("./socket");
const { registerCrawlerAdminRoutes } = require("./adminRoutes");
const { createCrawlerRuntime } = require("./runtime");

const router = express.Router();

const runtime = createCrawlerRuntime();

registerCrawlerAdminRoutes(router, runtime.adminRoutesDeps);

module.exports = {
  router,
  initializeSocket,
  notifyClientsOfChanges,
  startCrawlerBackgroundJobs: runtime.startCrawlerBackgroundJobs,
};
