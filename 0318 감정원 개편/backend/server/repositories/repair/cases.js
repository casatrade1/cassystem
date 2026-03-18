async function getRepairCaseByItemIdForUpdate(conn, itemId) {
  const [rows] = await conn.query(
    `
    SELECT *
    FROM wms_repair_cases
    WHERE item_id = ?
    LIMIT 1
    FOR UPDATE
    `,
    [itemId],
  );
  return rows[0] || null;
}

async function getRepairCaseIdAndStateByItemIdForUpdate(conn, itemId) {
  const [rows] = await conn.query(
    `
    SELECT id, case_state
    FROM wms_repair_cases
    WHERE item_id = ?
    LIMIT 1
    FOR UPDATE
    `,
    [itemId],
  );
  return rows[0] || null;
}

module.exports = {
  getRepairCaseByItemIdForUpdate,
  getRepairCaseIdAndStateByItemIdForUpdate,
};

