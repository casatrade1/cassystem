const { pool } = require("./db");
const { LOCATION_SEEDS } = require("./locations");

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

async function ensureTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS wms_locations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(50) NOT NULL UNIQUE,
      name VARCHAR(100) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS wms_items (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      item_uid VARCHAR(40) NOT NULL UNIQUE,
      member_name VARCHAR(100) NULL,
      auction_source VARCHAR(30) NULL,
      auction_lot_no VARCHAR(80) NULL,
      external_barcode VARCHAR(120) NULL,
      internal_barcode VARCHAR(120) NULL,
      request_type TINYINT NOT NULL DEFAULT 0,
      current_status VARCHAR(50) NOT NULL DEFAULT 'DOMESTIC_ARRIVED',
      current_location_code VARCHAR(50) NOT NULL DEFAULT 'DOMESTIC_ARRIVAL_ZONE',
      hold_reason VARCHAR(255) NULL,
      metadata_text LONGTEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_wms_external_barcode (external_barcode),
      UNIQUE KEY uq_wms_internal_barcode (internal_barcode),
      KEY idx_wms_items_location (current_location_code),
      KEY idx_wms_items_status (current_status),
      CONSTRAINT fk_wms_items_location_code
        FOREIGN KEY (current_location_code) REFERENCES wms_locations(code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS wms_scan_events (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      item_id BIGINT NOT NULL,
      barcode_input VARCHAR(120) NOT NULL,
      from_location_code VARCHAR(50) NULL,
      to_location_code VARCHAR(50) NOT NULL,
      prev_status VARCHAR(50) NULL,
      next_status VARCHAR(50) NOT NULL,
      action_type VARCHAR(50) NOT NULL DEFAULT 'MOVE',
      staff_name VARCHAR(100) NULL,
      note VARCHAR(500) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_wms_scan_events_item (item_id),
      KEY idx_wms_scan_events_to_location (to_location_code),
      CONSTRAINT fk_wms_scan_events_item
        FOREIGN KEY (item_id) REFERENCES wms_items(id),
      CONSTRAINT fk_wms_scan_events_from_location
        FOREIGN KEY (from_location_code) REFERENCES wms_locations(code),
      CONSTRAINT fk_wms_scan_events_to_location
        FOREIGN KEY (to_location_code) REFERENCES wms_locations(code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS wms_member_onboarding (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      member_name VARCHAR(100) NOT NULL,
      phone VARCHAR(40) NULL,
      signup_sheet_row_id VARCHAR(40) NULL,
      owner_staff_name VARCHAR(100) NULL,
      onboarding_status VARCHAR(50) NOT NULL DEFAULT 'NEW',
      note VARCHAR(500) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_wms_member_onboarding_status (onboarding_status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS wms_repair_cases (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      item_id BIGINT NOT NULL,
      repair_sheet_row_id VARCHAR(40) NULL,
      proposal_status VARCHAR(50) NOT NULL DEFAULT 'REPAIR_PROPOSED',
      work_status VARCHAR(50) NOT NULL DEFAULT 'WAITING',
      result_status VARCHAR(50) NOT NULL DEFAULT 'OPEN',
      repair_requested TINYINT(1) NOT NULL DEFAULT 0,
      note VARCHAR(500) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_wms_repair_cases_item (item_id),
      CONSTRAINT fk_wms_repair_cases_item
        FOREIGN KEY (item_id) REFERENCES wms_items(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  for (const loc of LOCATION_SEEDS) {
    await pool.query(
      `
      INSERT INTO wms_locations (code, name, sort_order, is_active)
      VALUES (?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        sort_order = VALUES(sort_order),
        is_active = VALUES(is_active)
      `,
      [loc.code, loc.name, loc.sort],
    );
  }

  // 레거시 입고존(INBOUND_ZONE)은 운영에서 제외
  await pool
    .query(
      `
      UPDATE wms_locations
      SET is_active = 0
      WHERE code = 'INBOUND_ZONE'
      `,
    )
    .catch(() => {});

  // 레거시 검수존은 내부수선존으로 이관 후 운영에서 제외
  await pool
    .query(
      `
      UPDATE wms_items
      SET current_location_code = 'INTERNAL_REPAIR_ZONE',
          current_status = 'INTERNAL_REPAIR_IN_PROGRESS',
          updated_at = NOW()
      WHERE current_location_code = 'INSPECT_ZONE'
      `,
    )
    .catch(() => {});
  await pool
    .query(
      `
      UPDATE wms_locations
      SET is_active = 0
      WHERE code = 'INSPECT_ZONE'
      `,
    )
    .catch(() => {});

  // 수선팀검수중존은 내부수선존으로 통합 후 운영에서 제외
  await pool
    .query(
      `
      UPDATE wms_items
      SET current_location_code = 'INTERNAL_REPAIR_ZONE',
          current_status = 'INTERNAL_REPAIR_IN_PROGRESS',
          updated_at = NOW()
      WHERE current_location_code = 'REPAIR_TEAM_CHECK_ZONE'
      `,
    )
    .catch(() => {});
  await pool
    .query(
      `
      UPDATE wms_locations
      SET is_active = 0
      WHERE code = 'REPAIR_TEAM_CHECK_ZONE'
      `,
    )
    .catch(() => {});

  // 감정출력존은 출고존으로 통합 후 운영에서 제외
  await pool
    .query(
      `
      UPDATE wms_items
      SET current_location_code = 'OUTBOUND_ZONE',
          current_status = 'OUTBOUND_READY',
          updated_at = NOW()
      WHERE current_location_code = 'AUTH_ZONE'
      `,
    )
    .catch(() => {});
  await pool
    .query(
      `
      UPDATE wms_locations
      SET is_active = 0
      WHERE code = 'AUTH_ZONE'
      `,
    )
    .catch(() => {});

  // 레거시 수선존(REPAIR_ZONE)은 내부수선존으로 이관 후 운영에서 제외
  await pool
    .query(
      `
      UPDATE wms_items
      SET current_location_code = 'INTERNAL_REPAIR_ZONE',
          current_status = 'INTERNAL_REPAIR_IN_PROGRESS',
          updated_at = NOW()
      WHERE current_location_code = 'REPAIR_ZONE'
      `,
    )
    .catch(() => {});
  await pool
    .query(
      `
      UPDATE wms_locations
      SET is_active = 0
      WHERE code = 'REPAIR_ZONE'
      `,
    )
    .catch(() => {});

  // 출고존/출고완료존 통합: 출고완료존 데이터는 출고존으로 이관
  await pool
    .query(
      `
      UPDATE wms_items
      SET current_location_code = 'OUTBOUND_ZONE',
          current_status = 'SHIPPED',
          updated_at = NOW()
      WHERE current_location_code = 'SHIPPED_ZONE'
      `,
    )
    .catch(() => {});
  await pool
    .query(
      `
      UPDATE wms_locations
      SET is_active = 0
      WHERE code = 'SHIPPED_ZONE'
      `,
    )
    .catch(() => {});

  const wmsColumns = await getTableColumns(pool, "wms_items");
  if (!wmsColumns.has("source_bid_type")) {
    await pool.query(`
      ALTER TABLE wms_items
      ADD COLUMN source_bid_type VARCHAR(20) NULL
    `);
  }
  if (!wmsColumns.has("source_bid_id")) {
    await pool.query(`
      ALTER TABLE wms_items
      ADD COLUMN source_bid_id BIGINT NULL
    `);
  }
  if (!wmsColumns.has("source_item_id")) {
    await pool.query(`
      ALTER TABLE wms_items
      ADD COLUMN source_item_id VARCHAR(120) NULL
    `);
  }
  if (!wmsColumns.has("source_scheduled_date")) {
    await pool.query(`
      ALTER TABLE wms_items
      ADD COLUMN source_scheduled_date DATETIME NULL
    `);
  }

  await pool
    .query(
      `
    CREATE INDEX idx_wms_source_bid ON wms_items (source_bid_type, source_bid_id)
  `,
    )
    .catch(() => {});
  await pool
    .query(
      `
    CREATE INDEX idx_wms_source_item ON wms_items (source_item_id)
  `,
    )
    .catch(() => {});
}

module.exports = {
  getTableColumns,
  ensureTables,
};
