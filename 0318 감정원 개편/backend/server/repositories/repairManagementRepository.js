async function getRepairSheetSetting(conn, settingKey) {
  const [rows] = await conn.query(
    `
    SELECT setting_key, sheet_url, sheet_id, sheet_gid, updated_at
    FROM wms_repair_sheet_settings
    WHERE setting_key = ?
    LIMIT 1
    `,
    [settingKey],
  );
  const row = rows[0] || null;
  if (!row) return null;
  return {
    settingKey: row.setting_key,
    sheetUrl: row.sheet_url || null,
    sheetId: row.sheet_id || null,
    sheetGid: row.sheet_gid || null,
    updatedAt: row.updated_at || null,
  };
}

async function upsertRepairSheetSetting(
  conn,
  settingKey,
  { sheetUrl, sheetId, sheetGid, updatedBy },
) {
  await conn.query(
    `
    INSERT INTO wms_repair_sheet_settings (setting_key, sheet_url, sheet_id, sheet_gid, updated_by)
    VALUES (?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      sheet_url = VALUES(sheet_url),
      sheet_id = VALUES(sheet_id),
      sheet_gid = VALUES(sheet_gid),
      updated_by = VALUES(updated_by),
      updated_at = NOW()
    `,
    [settingKey, sheetUrl, sheetId, sheetGid, String(updatedBy || "admin")],
  );
  return {
    ok: true,
    settingKey,
    sheetUrl: sheetUrl || null,
    sheetId: sheetId || null,
    sheetGid: sheetGid || null,
  };
}

module.exports = {
  getRepairSheetSetting,
  upsertRepairSheetSetting,
};

