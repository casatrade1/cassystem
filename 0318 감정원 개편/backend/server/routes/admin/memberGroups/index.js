const express = require("express");

const router = express.Router();

router.use("/", require("./groups"));
router.use("/", require("./members"));

module.exports = router;
