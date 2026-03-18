const express = require("express");
const { requireAdmin } = require("../utils/adminAuth");
const sheetsRoutes = require("./repair-management/sheets");
const vendorRoutes = require("./repair-management/vendors");
const caseRoutes = require("./repair-management/cases");

const router = express.Router();

function isAdmin(req, res, next) {
  return requireAdmin(req, res, next);
}

router.use(isAdmin);
router.use(sheetsRoutes);
router.use(vendorRoutes);
router.use(caseRoutes);

module.exports = router;
