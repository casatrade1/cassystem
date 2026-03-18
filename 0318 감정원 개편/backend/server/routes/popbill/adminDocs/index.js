const express = require("express");

const router = express.Router();

router.use("/", require("./listDocuments"));
router.use("/", require("./retryIssue"));

module.exports = router;
