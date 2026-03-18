// routes/popbill.js - 팝빌 API + Cron 통합 (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./popbill/user"));
router.use("/", require("./popbill/adminIssue"));
router.use("/", require("./popbill/adminDocs"));

const { autoCheckPayments } = require("./popbill/autoCheckPayments");
router.autoCheckPayments = autoCheckPayments;

module.exports = router;

