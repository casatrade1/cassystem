// routes/certificate.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./certificate/issue"));
router.use("/", require("./certificate/list"));
router.use("/", require("./certificate/completion"));
router.use("/", require("./certificate/download"));
router.use("/", require("./certificate/qrcode"));
router.use("/", require("./certificate/public"));

module.exports = router;
