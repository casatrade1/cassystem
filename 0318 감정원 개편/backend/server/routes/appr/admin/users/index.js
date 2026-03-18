const express = require("express");

const router = express.Router();

router.use("/", require("./list"));
router.use("/", require("./update"));

module.exports = router;
