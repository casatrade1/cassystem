const express = require("express");

const router = express.Router();

router.use("/", require("./approve"));
router.use("/", require("./reject"));

module.exports = router;
