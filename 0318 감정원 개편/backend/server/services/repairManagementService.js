const sheetsHandlers = require("./repair/handlers/sheets");
const reconcileHandlers = require("./repair/handlers/reconcile");
const vendorHandlers = require("./repair/handlers/vendors");
const casesHandlers = require("./repair/handlers/cases");
const upsertCaseHandlers = require("./repair/handlers/upsertCase");
const sheetPushHandlers = require("./repair/handlers/sheetPush");
const noRepairHandlers = require("./repair/handlers/noRepair");
const externalQuoteHandlers = require("./repair/handlers/externalQuote");
const caseLifecycleHandlers = require("./repair/handlers/caseLifecycle");
const stageHandlers = require("./repair/handlers/stage");
const caseImagesHandlers = require("./repair/handlers/caseImages");

module.exports = {
  getSheetSettings: sheetsHandlers.getSheetSettings,
  updateSheetSetting: sheetsHandlers.updateSheetSetting,
  syncMainOverview: sheetsHandlers.syncMainOverview,
  syncCompletedHistory: sheetsHandlers.syncCompletedHistory,

  syncVendor: reconcileHandlers.syncVendor,
  batchReconcile: reconcileHandlers.batchReconcile,
  getBatchReconcileStatus: reconcileHandlers.getBatchReconcileStatus,

  listVendors: vendorHandlers.listVendors,
  createVendor: vendorHandlers.createVendor,
  updateVendor: vendorHandlers.updateVendor,
  deleteVendor: vendorHandlers.deleteVendor,

  listCases: casesHandlers.listCases,
  exportCsv: casesHandlers.exportCsv,

  upsertCase: upsertCaseHandlers.upsertCase,

  pushExternalSheet: sheetPushHandlers.pushExternalSheet,
  pushInternalSheet: sheetPushHandlers.pushInternalSheet,
  pushPendingExternalSheets: sheetPushHandlers.pushPendingExternalSheets,

  noRepairComplete: noRepairHandlers.noRepairComplete,
  syncExternalQuote: externalQuoteHandlers.syncExternalQuote,

  acceptCase: caseLifecycleHandlers.acceptCase,
  markSent: caseLifecycleHandlers.markSent,
  rejectCase: caseLifecycleHandlers.rejectCase,
  repairComplete: caseLifecycleHandlers.repairComplete,
  shipCase: caseLifecycleHandlers.shipCase,

  setItemStage: stageHandlers.setItemStage,

  uploadCaseImages: caseImagesHandlers.uploadCaseImages,
};
