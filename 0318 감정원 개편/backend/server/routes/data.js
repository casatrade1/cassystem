// routes/data.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./data/list"));
router.use("/", require("./data/recommended"));
router.use("/", require("./data/stats"));
router.use("/", require("./data/filters"));
router.use("/", require("./data/exchangeRate"));

module.exports = router;

