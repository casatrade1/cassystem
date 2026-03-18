const express = require("express");
const router = express.Router();

router.use(require("./live"));
router.use(require("./direct"));

module.exports = router;
