const express = require("express");

const router = express.Router();

router.use(require("./list"));
router.use(require("./getById"));
router.use(require("./updateById"));

module.exports = router;
