async function ensureRepairVendorActive(conn, vendorName) {
  const normalizedName = String(vendorName || "").trim();
  if (!normalizedName) return { ok: false, error: "vendorName is required" };

  await conn.query(
    `
    INSERT INTO wms_repair_vendors (name, is_active)
    VALUES (?, 1)
    ON DUPLICATE KEY UPDATE
      is_active = 1,
      updated_at = NOW()
    `,
    [normalizedName],
  );
  return { ok: true, name: normalizedName };
}

module.exports = {
  ensureRepairVendorActive,
};

