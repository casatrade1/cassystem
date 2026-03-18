const { pool } = require("../../../utils/DB");
const { requireAdmin } = require("../../../utils/adminAuth");

const isAdmin = requireAdmin;

const DEFAULT_MEMBER_GROUPS = ["artecasa", "doyakcasa"];
let memberGroupTablesReady = false;

async function ensureMemberGroupTables() {
  if (!memberGroupTablesReady) {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS member_groups (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        sort_order INT DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_name (name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_member_groups (
        user_id INT NOT NULL,
        group_id INT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, group_id),
        KEY idx_umg_group_id (group_id),
        CONSTRAINT fk_umg_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT fk_umg_group_id FOREIGN KEY (group_id) REFERENCES member_groups (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    memberGroupTablesReady = true;
  }

  for (let idx = 0; idx < DEFAULT_MEMBER_GROUPS.length; idx += 1) {
    const groupName = DEFAULT_MEMBER_GROUPS[idx];
    await pool.query(
      `
      INSERT INTO member_groups (name, sort_order)
      VALUES (?, ?)
      ON DUPLICATE KEY UPDATE
        sort_order = VALUES(sort_order)
      `,
      [groupName, idx + 1],
    );
  }
}

function normalizeUserIds(input) {
  if (!Array.isArray(input)) return [];
  const uniq = new Set();
  for (const raw of input) {
    const parsed = parseInt(raw, 10);
    if (Number.isInteger(parsed) && parsed > 0) uniq.add(parsed);
  }
  return Array.from(uniq);
}

module.exports = {
  pool,
  isAdmin,
  ensureMemberGroupTables,
  normalizeUserIds,
};

