const express = require("express");
const controller = require("../../services/repairManagementService");

const router = express.Router();

router.get("/vendors", controller.listVendors);
router.post("/vendors", controller.createVendor);
router.put("/vendors/:id", controller.updateVendor);
router.delete("/vendors/:id", controller.deleteVendor);

module.exports = router;

