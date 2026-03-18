// routes/values.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./values/list"));
router.use("/", require("./values/brandsWithCount"));
router.use("/", require("./values/scheduledDatesWithCount"));
router.use("/", require("./values/brands"));
router.use("/", require("./values/categories"));
router.use("/", require("./values/ranks"));
router.use("/", require("./values/aucNums"));
router.use("/", require("./values/invalidateCache"));

module.exports = router;

