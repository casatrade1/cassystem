async function reconcileDoneCasesToRepairDoneZone(conn) {
  // 과거 데이터 중 DONE인데 존코드가 내부/외부에 남아 있는 건을 수선완료존으로 정합한다.
  await conn.query(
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

