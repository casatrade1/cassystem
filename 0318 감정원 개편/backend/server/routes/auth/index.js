const express = require("express");

const router = express.Router();

router.use("/", require("./login"));
router.use("/", require("./logout"));
router.use("/", require("./user"));
router.use("/", require("./register"));
router.use("/", require("./preview"));

module.exports = router;
