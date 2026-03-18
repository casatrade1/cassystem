const express = require("express");

const router = express.Router();

router.use("/", require("./publicGet"));
router.use("/", require("./detailGet"));
router.use("/", require("./download"));
router.use("/", require("./qrcode"));

module.exports = router;
