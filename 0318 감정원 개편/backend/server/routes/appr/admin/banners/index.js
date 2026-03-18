const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
  uuidv4,
  bannerUpload,
} = require("../shared");

router.use("/", require("./list"));
router.use("/", require("./create"));
router.use("/", require("./update"));
router.use("/", require("./remove"));

module.exports = router;
