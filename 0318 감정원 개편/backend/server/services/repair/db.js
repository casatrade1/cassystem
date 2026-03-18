const { pool } = require("../../utils/DB");
const repairSchemaRepo = require("../../repositories/repair/schema");
const repairConstants = require("./constants");

const { DEFAULT_VENDORS } = repairConstants;

async function ensureRepairTables(conn) {
  return repairSchemaRepo.ensureRepairTables(conn, { defaultVendors: DEFAULT_VENDORS });
}

module.exports = {
  pool,
  ensureRepairTables,
};

