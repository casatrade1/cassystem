const crypto = require("crypto");

const { pool } = require("../../utils/DB");
const { ensureAdminPermissionTable } = require("../../utils/adminAccess");

function hashPassword(password) {
  if (!password) return "";
  return crypto.createHash("sha256").update(password).digest("hex");
}

module.exports = {
  pool,
  ensureAdminPermissionTable,
  hashPassword,
};
