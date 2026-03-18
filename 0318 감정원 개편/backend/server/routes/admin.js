// routes/admin.js
const express = require("express");

const router = express.Router();
router.use("/", require("./admin/pages"));
router.use("/", require("./admin/notices"));
router.use("/", require("./admin/access"));
router.use("/", require("./admin/settings"));
router.use("/", require("./admin/values"));
router.use("/", require("./admin/invoices"));
router.use("/", require("./admin/memberGroups"));
router.use("/", require("./admin/export"));

module.exports = router;
