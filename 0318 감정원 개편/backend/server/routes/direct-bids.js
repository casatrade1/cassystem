// routes/direct-bids.js - 직접 경매(고전적인 경매) 라우터 (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./direct-bids/list"));
router.use("/", require("./direct-bids/options"));
router.use("/", require("./direct-bids/create"));
router.use("/", require("./direct-bids/adminActions"));
router.use("/", require("./direct-bids/item"));

module.exports = router;

