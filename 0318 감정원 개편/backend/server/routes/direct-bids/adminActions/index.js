const express = require("express");
const router = express.Router();

router.use(require("./complete"));
router.use(require("./cancel"));
router.use(require("./submit"));
router.use(require("./markSubmitted"));

module.exports = router;
