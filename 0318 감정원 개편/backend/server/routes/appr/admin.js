// routes/appr/admin.js
const express = require("express");

const router = express.Router();

router.use("/", require("./admin/banners"));
router.use("/", require("./admin/users"));
router.use("/", require("./admin/appraisals"));
router.use("/", require("./admin/restorationServices"));
router.use("/", require("./admin/restorations"));
router.use("/", require("./admin/payments"));
router.use("/", require("./admin/authenticityGuides"));

module.exports = router;
