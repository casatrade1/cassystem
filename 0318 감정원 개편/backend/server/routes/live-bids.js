// routes/live-bids.js - 현장 경매(1차->2차->최종) 라우터 (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./live-bids/list"));
router.use("/", require("./live-bids/create"));
router.use("/", require("./live-bids/stages"));
router.use("/", require("./live-bids/adminActions"));
router.use("/", require("./live-bids/item"));

module.exports = router;

