async function getTableColumns(conn, tableName) {
  const [rows] = await conn.query(
    `
    SELECT COLUMN_NAME
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
    `,
    [tableName],
  );
  return new Set(rows.map((r) => r.COLUMN_NAME));
}

async function ensureRepairTables(conn, { defaultVendors = [] } = {}) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS wms_repair_vendors (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      sheet_url VARCHAR(600) NULL,
      sheet_id VARCHAR(180) NULL,
      sheet_gid VARCHAR(40) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_wms_repair_vendor_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await conn.query(`
    CREATE TABLE IF NOT EXISTS wms_repair_cases (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      item_id BIGINT NOT NULL,
      decision_type VARCHAR(30) NULL,
      vendor_name VARCHAR(120) NULL,
      repair_note TEXT NULL,
      repair_amount DECIMAL(14,2) NULL,
      repair_eta VARCHAR(120) NULL,
      repair_images LONGTEXT NULL,
      proposal_text LONGTEXT NULL,
      internal_note TEXT NULL,
      case_state VARCHAR(30) NOT NULL DEFAULT 'PROPOSED',
      repair_requested TINYINT(1) NOT NULL DEFAULT 0,
      proposed_at DATETIME NULL,
      accepted_at DATETIME NULL,
      rejected_at DATETIME NULL,
      completed_at DATETIME NULL,
      external_sent_at DATETIME NULL,
      external_synced_at DATETIME NULL,
      internal_sent_at DATETIME NULL,
      internal_synced_at DATETIME NULL,
      created_by VARCHAR(100) NULL,
      updated_by VARCHAR(100) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_wms_repair_cases_item (item_id),
      KEY idx_wms_repair_cases_updated_at (updated_at),
      CONSTRAINT fk_wms_repair_cases_item
        FOREIGN KEY (item_id) REFERENCES wms_items(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
  await conn.query(`
    CREATE TABLE IF NOT EXISTS wms_repair_sheet_settings (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      setting_key VARCHAR(60) NOT NULL,
      sheet_url VARCHAR(600) NULL,
      sheet_id VARCHAR(180) NULL,
      sheet_gid VARCHAR(40) NULL,
      updated_by VARCHAR(100) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_wms_repair_sheet_settings_key (setting_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  const vendorCols = await getTableColumns(conn, "wms_repair_vendors");
  if (!vendorCols.has("sheet_url")) {
    await conn.query(
      `ALTER TABLE wms_repair_vendors ADD COLUMN sheet_url VARCHAR(600) NULL`,
    );
  }
  if (!vendorCols.has("sheet_id")) {
    await conn.query(
      `ALTER TABLE wms_repair_vendors ADD COLUMN sheet_id VARCHAR(180) NULL`,
    );
  }
  if (!vendorCols.has("sheet_gid")) {
    await conn.query(
      `ALTER TABLE wms_repair_vendors ADD COLUMN sheet_gid VARCHAR(40) NULL`,
    );
  }

  const caseCols = await getTableColumns(conn, "wms_repair_cases");
  if (!caseCols.has("decision_type")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN decision_type VARCHAR(30) NULL`,
    );
  }
  if (!caseCols.has("vendor_name")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN vendor_name VARCHAR(120) NULL`,
    );
  }
  if (!caseCols.has("repair_note")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN repair_note TEXT NULL`,
    );
  }
  if (!caseCols.has("repair_amount")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN repair_amount DECIMAL(14,2) NULL`,
    );
  }
  if (!caseCols.has("repair_eta")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN repair_eta VARCHAR(120) NULL`,
    );
  }
  if (!caseCols.has("repair_images")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN repair_images LONGTEXT NULL`,
    );
  }
  if (!caseCols.has("proposal_text")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN proposal_text LONGTEXT NULL`,
    );
  }
  if (!caseCols.has("internal_note")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN internal_note TEXT NULL`,
    );
  }
  if (!caseCols.has("created_by")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN created_by VARCHAR(100) NULL`,
    );
  }
  if (!caseCols.has("updated_by")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN updated_by VARCHAR(100) NULL`,
    );
  }
  if (!caseCols.has("case_state")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN case_state VARCHAR(30) NOT NULL DEFAULT 'PROPOSED'`,
    );
  }
  if (!caseCols.has("repair_requested")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN repair_requested TINYINT(1) NOT NULL DEFAULT 0`,
    );
  }
  if (!caseCols.has("proposed_at")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN proposed_at DATETIME NULL`,
    );
  }
  if (!caseCols.has("accepted_at")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN accepted_at DATETIME NULL`,
    );
  }
  if (!caseCols.has("rejected_at")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN rejected_at DATETIME NULL`,
    );
  }
  if (!caseCols.has("completed_at")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN completed_at DATETIME NULL`,
    );
  }
  if (!caseCols.has("external_synced_at")) {
    await conn.query(
      `ALTER TABLE wms_repair_cases ADD COLUMN external_synced_at DATETIME NULL`,
    );
  }
  if (!caseCols.has("external_sent_at")) {
    try {
      await conn.query(
        `ALTER TABLE wms_repair_cases ADD COLUMN external_sent_at DATETIME NULL`,
      );
    } catch (error) {
      if (error?.code !== "ER_DUP_FIELDNAME") throw error;
    }
  }
  if (!caseCols.has("internal_sent_at")) {
    try {
      await conn.query(
        `ALTER TABLE wms_repair_cases ADD COLUMN internal_sent_at DATETIME NULL`,
      );
    } catch (error) {
      if (error?.code !== "ER_DUP_FIELDNAME") throw error;
    }
  }
  if (!caseCols.has("internal_synced_at")) {
    try {
      await conn.query(
        `ALTER TABLE wms_repair_cases ADD COLUMN internal_synced_at DATETIME NULL`,
      );
    } catch (error) {
      if (error?.code !== "ER_DUP_FIELDNAME") throw error;
    }
  }

  await conn.query(
    `
    UPDATE wms_repair_cases
    SET case_state = 'PROPOSED'
    WHERE case_state IS NULL OR TRIM(case_state) = ''
    `,
  );
  await conn.query(
    `
    UPDATE wms_repair_cases
    SET repair_requested = 0
    WHERE repair_requested IS NULL
    `,
  );

  // 과거 데이터 정합성 보정:
  // 1단계(ARRIVED)인데 외부/내부 수선 정보가 남아 있으면 시트 재전송의 원인이 될 수 있어
  // 앱 시작 시점에 한 번 정리한다.
  await conn.query(
    `
    UPDATE wms_repair_cases
    SET decision_type = NULL,
        vendor_name = NULL,
        repair_note = NULL,
        repair_amount = NULL,
        repair_eta = NULL,
        repair_images = NULL,
        proposal_text = NULL,
        internal_note = NULL,
        proposed_at = NULL,
        accepted_at = NULL,
        rejected_at = NULL,
        completed_at = NULL,
        external_sent_at = NULL,
        external_synced_at = NULL,
        internal_sent_at = NULL,
        internal_synced_at = NULL,
        updated_at = NOW()
    WHERE UPPER(TRIM(COALESCE(case_state, ''))) = 'ARRIVED'
      AND (
        decision_type IS NOT NULL
        OR vendor_name IS NOT NULL
        OR repair_note IS NOT NULL
        OR repair_amount IS NOT NULL
        OR repair_eta IS NOT NULL
        OR repair_images IS NOT NULL
        OR proposal_text IS NOT NULL
        OR internal_note IS NOT NULL
        OR proposed_at IS NOT NULL
        OR accepted_at IS NOT NULL
        OR rejected_at IS NOT NULL
        OR completed_at IS NOT NULL
        OR external_sent_at IS NOT NULL
        OR external_synced_at IS NOT NULL
        OR internal_sent_at IS NOT NULL
        OR internal_synced_at IS NOT NULL
      )
    `,
  );

  for (const name of defaultVendors) {
    await conn.query(
      `
      INSERT INTO wms_repair_vendors (name, is_active)
      VALUES (?, 1)
      ON DUPLICATE KEY UPDATE
        is_active = VALUES(is_active),
        updated_at = NOW()
      `,
      [name],
    );
  }
}

module.exports = {
  getTableColumns,
  ensureRepairTables,
};
