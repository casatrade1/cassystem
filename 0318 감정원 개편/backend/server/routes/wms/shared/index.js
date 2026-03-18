const { pool } = require("./db");
const { isAdmin } = require("./auth");
const {
  LOCATION_NAME_MAP,
  normalizeLocationCode,
  statusByLocation,
} = require("./locations");
const { triggerBoardBackfill } = require("./boardBackfill");
const { reconcileDoneCasesToRepairDoneZone } = require("./reconcile");
const { isLikelyItemBarcode, autoCreateItemByScan } = require("./scan");
const { syncBidStatusByLocation } = require("./bidSync");
const { ensureTables } = require("./schema");
const { fetchBidRequestInfo } = require("./bidRequest");
const {
  generateInternalBarcode,
  sourceByAuctionNum,
  toMysqlDatetime,
} = require("./barcode");

module.exports = {
  pool,
  isAdmin,
  LOCATION_NAME_MAP,
  normalizeLocationCode,
  triggerBoardBackfill,
  reconcileDoneCasesToRepairDoneZone,
  statusByLocation,
  isLikelyItemBarcode,
  autoCreateItemByScan,
  syncBidStatusByLocation,
  ensureTables,
  fetchBidRequestInfo,
  generateInternalBarcode,
  sourceByAuctionNum,
  toMysqlDatetime,
};
