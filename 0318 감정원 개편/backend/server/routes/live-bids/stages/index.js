const express = require("express");
const router = express.Router();

router.use(require("./second"));
router.use(require("./final"));

module.exports = router;
