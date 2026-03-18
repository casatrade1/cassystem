const express = require("express");

const router = express.Router();

router.use("/", require("./bid-results/user"));
router.use("/", require("./bid-results/admin"));
router.use("/", require("./bid-results/debug"));

module.exports = router;
