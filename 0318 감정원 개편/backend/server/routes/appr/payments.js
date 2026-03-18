// routes/appr/payments.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./payments/prepare"));
router.use("/", require("./payments/approve"));
router.use("/", require("./payments/webhook"));
router.use("/", require("./payments/history"));
// NOTE: keep param route last so it doesn't shadow static routes like /history
router.use("/", require("./payments/getPayment"));

module.exports = router;
