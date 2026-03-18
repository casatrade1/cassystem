const express = require("express");
const router = express.Router();

router.use(require("./issueCashbill"));
router.use(require("./issueTaxinvoice"));
router.use(require("./issueCashbillSettlement"));

module.exports = router;
