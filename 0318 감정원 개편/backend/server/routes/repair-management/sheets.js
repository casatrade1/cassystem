const express = require("express");
const controller = require("../../services/repairManagementService");

const router = express.Router();

router.get("/sheet-settings", controller.getSheetSettings);
router.put("/sheet-settings/:key", controller.updateSheetSetting);
router.post("/sheets/sync-main-overview", controller.syncMainOverview);
router.post("/sheets/sync-completed-history", controller.syncCompletedHistory);
router.post("/sheets/sync-vendor/:id", controller.syncVendor);

router.post("/sheets/batch-reconcile", controller.batchReconcile);
router.get("/sheets/batch-reconcile/status", controller.getBatchReconcileStatus);

module.exports = router;

