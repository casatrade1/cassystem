const { ensureAdminPermissionTable } = require("./adminAccess");

let ensureColumnPromise = null;

async function ensureAllowDirectFinalLiveBidColumn(pool) {
  if (ensureColumnPromise) {
    return ensureColumnPromise;
  }

  ensureColumnPromise = (async () => {
    await ensureAdminPermissionTable(pool);

    const [columns] = await pool.query(
      `
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'admin_panel_permissions'
        AND COLUMN_NAME = 'allow_direct_final_live_bid'
      LIMIT 1
      `,
    );

    if (!columns.length) {
      await pool.query(
        `
        ALTER TABLE admin_panel_permissions
        ADD COLUMN allow_direct_final_live_bid TINYINT(1) NOT NULL DEFAULT 0
        `,
      );
    }
  })().catch((error) => {
    ensureColumnPromise = null;
    throw error;
  });

  return ensureColumnPromise;
}

module.exports = {
  ensureAllowDirectFinalLiveBidColumn,
};
