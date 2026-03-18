const express = require("express");

const router = express.Router();

router.use("/", require("./create"));
router.use("/", require("./list"));
router.use("/", require("./getById"));

module.exports = router;
