// routes/bid-results/debug.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./debug/mismatch"));
router.use("/", require("./debug/fixMismatch"));

module.exports = router;
