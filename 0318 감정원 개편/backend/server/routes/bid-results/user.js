// routes/bid-results/user.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./user/list"));
router.use("/", require("./user/requestAppraisal"));
router.use("/", require("./user/requestRepair"));
router.use("/", require("./user/cancelRepair"));
router.use("/", require("./user/repairCases"));
router.use("/", require("./user/settlements"));

module.exports = router;
