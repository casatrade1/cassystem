const express = require("express");

const router = express.Router();

router.use(require("./create"));
router.use(require("./list"));
router.use(require("./remove"));
router.use(require("./bulkStatus"));
router.use(require("./bulkResult"));
router.use(require("./bulkDownloadPdf"));
router.use(require("./getById"));
router.use(require("./updateById"));

module.exports = router;
