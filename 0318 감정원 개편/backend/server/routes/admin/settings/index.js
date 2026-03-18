const express = require("express");

const router = express.Router();

router.use("/", require("./adminSettings"));
router.use("/", require("./filterSettings"));
router.use("/", require("./recommendSettings"));

module.exports = router;
