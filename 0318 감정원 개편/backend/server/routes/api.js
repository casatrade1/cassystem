// server/routes/api.js
const metricsModule = require("../utils/metrics");

// --- 기존 서비스 라우트 ---
const authRoutes = require("./auth");
const wishlistRoutes = require("./wishlist");
const dataRoutes = require("./data");
const { router: crawlerRoutes, initializeSocket } = require("./crawler");
const bidRoutes = require("./bid");
const adminMainRoutes = require("./admin");
const valuesRoutes = require("./values");
const detailRoutes = require("./detail");
const liveBidsRoutes = require("./live-bids");
const directBidsRoutes = require("./direct-bids");
const instantPurchasesRoutes = require("./instant-purchases");
const userRoutes = require("./users");
const dashboardRoutes = require("./dashboard");
const bidResultsRouter = require("./bid-results");
const depositsRoutes = require("./deposits");
const popbillRoutes = require("./popbill");
const wmsRoutes = require("./wms");
const repairManagementRoutes = require("./repair-management");
const shippingRoutes = require("./shipping");

// --- 감정 시스템 관련 라우트 ---
const appraisalsApprRoutes = require("./appr/appraisals");
const restorationsApprRoutes = require("./appr/restorations");
const paymentsApprRoutes = require("./appr/payments");
const usersApprRoutes = require("./appr/users");
const adminApiApprRoutes = require("./appr/admin");

function registerApiRoutes(app) {
  // --- API 라우트 마운트 ---
  app.use("/api/auth", authRoutes);
  app.use("/api/wishlist", wishlistRoutes);
  app.use("/api/data", dataRoutes);
  app.use("/api/crawler", crawlerRoutes);
  app.use("/api/bid", bidRoutes);
  app.use("/api/admin", adminMainRoutes);
  app.use("/api/values", valuesRoutes);
  app.use("/api/detail", detailRoutes);
  app.use("/api/live-bids", liveBidsRoutes);
  app.use("/api/direct-bids", directBidsRoutes);
  app.use("/api/instant-purchases", instantPurchasesRoutes);
  app.use("/api/users", userRoutes);
  app.use("/api/dashboard", dashboardRoutes);
  app.get("/api/metrics", metricsModule.getMetrics);
  app.post("/api/metrics/reset", metricsModule.resetMetrics);
  app.use("/api/bid-results", bidResultsRouter);
  app.use("/api/deposits", depositsRoutes);
  app.use("/api/popbill", popbillRoutes);
  app.use("/api/wms", wmsRoutes);
  app.use("/api/repair-management", repairManagementRoutes);
  app.use("/api/shipping", shippingRoutes);

  app.use("/api/appr/appraisals", appraisalsApprRoutes);
  app.use("/api/appr/restorations", restorationsApprRoutes);
  app.use("/api/appr/payments", paymentsApprRoutes);
  app.use("/api/appr/users", usersApprRoutes);
  app.use("/api/appr/admin", adminApiApprRoutes);
}

module.exports = {
  registerApiRoutes,
  initializeSocket,
};
