async function overwriteValuesFinalPriceFromLiveBids({ pool }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [matchedRows] = await conn.query(`
      SELECT COUNT(*) AS matchedCount
      FROM (
        SELECT vi.item_id
        FROM values_items vi
        JOIN (
          SELECT item_id, MAX(winning_price) AS winning_price
          FROM live_bids
          WHERE winning_price IS NOT NULL
            AND winning_price > 0
            AND status = 'completed'
          GROUP BY item_id
        ) lb ON vi.item_id = lb.item_id
      ) AS matched
    `);

    const [updateResult] = await conn.query(`
      UPDATE values_items vi
      JOIN (
        SELECT item_id, MAX(winning_price) AS winning_price
        FROM live_bids
        WHERE winning_price IS NOT NULL
          AND winning_price > 0
          AND status = 'completed'
        GROUP BY item_id
      ) lb ON vi.item_id = lb.item_id
      SET vi.final_price = lb.winning_price
      WHERE vi.final_price IS NULL
         OR ABS(CAST(vi.final_price AS DECIMAL(15,2)) - lb.winning_price) > 0.01
    `);

    await conn.commit();

    return {
      matchedCount: matchedRows[0]?.matchedCount || 0,
      updatedCount: updateResult.affectedRows || 0,
    };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = { overwriteValuesFinalPriceFromLiveBids };

