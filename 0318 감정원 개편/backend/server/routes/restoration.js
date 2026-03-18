// routes/restoration.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./restoration/servicesPublic"));
router.use("/", require("./restoration/requests"));
router.use("/", require("./restoration/servicesAdmin"));

module.exports = router;
