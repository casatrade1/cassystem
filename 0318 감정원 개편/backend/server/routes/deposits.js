// routes/deposits.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./deposits/userActions"));
router.use("/", require("./deposits/userInfo"));
router.use("/", require("./deposits/adminActions"));
router.use("/", require("./deposits/adminQueries"));
router.use("/", require("./deposits/adminUserSettings"));

module.exports = router;

