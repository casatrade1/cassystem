const express = require("express");

const router = express.Router();

router.use(require("./list"));
router.use(require("./create"));
router.use(require("./permissions"));
router.use(require("./finalLiveBidPermission"));
router.use(require("./password"));
router.use(require("./remove"));

module.exports = router;
