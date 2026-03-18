const express = require("express");
const router = express.Router();

router.use("/", require("./wms/init"));
router.use("/", require("./wms/locations"));
router.use("/", require("./wms/items"));
router.use("/", require("./wms/scan"));
router.use("/", require("./wms/board"));
router.use("/", require("./wms/auctionCompleted"));
router.use("/", require("./wms/auctionLabels"));

module.exports = router;

