const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
  uuidv4,
  restorationUpload,
} = require("../shared");

router.use("/", require("./list"));
router.use("/", require("./create"));
router.use("/", require("./update"));
router.use("/", require("./disable"));

module.exports = router;
