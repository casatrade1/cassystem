const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
} = require("../shared");

router.use("/", require("./list"));
router.use("/", require("./getById"));

module.exports = router;
