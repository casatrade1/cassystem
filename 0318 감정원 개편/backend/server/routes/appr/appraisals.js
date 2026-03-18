// routes/appr/appraisals.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./appraisals/create"));
router.use("/", require("./appraisals/list"));
router.use("/", require("./appraisals/my"));
router.use("/", require("./appraisals/authenticityGuides"));
router.use("/", require("./appraisals/banners"));
router.use("/", require("./appraisals/certificate"));
router.use("/", require("./appraisals/appraisalDetail"));

module.exports = router;
