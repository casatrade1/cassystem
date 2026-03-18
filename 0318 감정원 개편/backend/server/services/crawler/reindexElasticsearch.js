async function reindexElasticsearch({ esManager, pool, tableName, batchSize }) {
  try {
    if (!esManager.isHealthy()) {
      console.log("ES not available, skipping reindexing");
      return;
    }

    console.log(`\n🔄 Starting Elasticsearch reindexing for ${tableName}...`);

    try {
      await esManager.deleteIndex(tableName);
      console.log(`✓ Deleted index: ${tableName}`);
    } catch (error) {
      console.log(`→ Index ${tableName} does not exist or already deleted`);
    }

    await esManager.createIndex(tableName);
    console.log(`✓ Created index: ${tableName}`);

    const whereClause =
      tableName === "crawled_items"
        ? "WHERE is_enabled = 1 AND title IS NOT NULL"
        : "WHERE title IS NOT NULL";

    const [items] = await pool.query(`
      SELECT 
        item_id, title, brand, category, 
        auc_num, scheduled_date
      FROM ${tableName}
      ${whereClause}
    `);

    if (items.length === 0) {
      console.log(`No items to index in ${tableName}`);
      return;
    }

    console.log(`Found ${items.length} items to reindex`);

    let totalIndexed = 0;
    let totalErrors = 0;

    for (let i = 0; i < items.length; i += batchSize) {
      const batch = items.slice(i, i + batchSize);
      const batchNum = Math.floor(i / batchSize) + 1;
      const totalBatches = Math.ceil(items.length / batchSize);

      const result = await esManager.bulkIndex(tableName, batch);
      totalIndexed += result.indexed;
      totalErrors += result.errors;

      console.log(
        `  Batch ${batchNum}/${totalBatches}: indexed ${result.indexed}, errors ${result.errors}`,
      );

      if (i + batchSize < items.length) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }

    console.log(
      `✓ Elasticsearch reindexing complete: ${totalIndexed} indexed, ${totalErrors} errors\n`,
    );
  } catch (error) {
    console.error(
      `✗ Elasticsearch reindexing failed for ${tableName}:`,
      error.message,
    );
  }
}

module.exports = { reindexElasticsearch };

