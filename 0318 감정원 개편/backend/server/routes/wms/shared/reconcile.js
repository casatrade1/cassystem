const { pool } = require("./db");

async function reconcileDoneCasesToRepairDoneZone() {
  await pool.query(
    `
    UPDATE wms_items i
    INNER JOIN wms_repair_cases rc
      ON rc.item_id = i.id
    SET i.current_location_code = 'REPAIR_DONE_ZONE',
        i.current_status = 'REPAIR_DONE',
        i.updated_at = NOW()
    WHERE UPPER(TRIM(COALESCE(rc.case_state, ''))) = 'DONE'
      AND i.current_status <> 'COMPLETED'
      AND i.current_location_code NOT IN ('REPAIR_DONE_ZONE', 'OUTBOUND_ZONE')
    `,
  );
}

module.exports = {
  reconcileDoneCasesToRepairDoneZone,
};

