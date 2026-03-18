// routes/dashboard.js - 대시보드 API 라우터 (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./dashboard/summary"));
router.use("/", require("./dashboard/activities"));
router.use("/", require("./dashboard/kpi"));
router.use("/", require("./dashboard/activeAuctions"));
router.use("/", require("./dashboard/activeUsers"));
router.use("/", require("./dashboard/executiveSummary"));
router.use("/", require("./dashboard/pendingDomesticItems"));

module.exports = router;

