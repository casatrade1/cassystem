// routes/bid-results/admin.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./admin/settlementsList"));
router.use("/", require("./admin/settlementsUpdate"));
router.use("/", require("./admin/settlementsBulkUpdate"));
router.use("/", require("./admin/bidResultsList"));
router.use("/", require("./admin/bidResultsDetail"));

module.exports = router;
