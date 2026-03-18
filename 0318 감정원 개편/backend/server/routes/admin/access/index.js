const express = require("express");

const router = express.Router();

router.use(require("./status"));
router.use(require("./meAccess"));
router.use(require("./adminAccounts"));
router.use(require("./activityLogs"));

module.exports = router;

