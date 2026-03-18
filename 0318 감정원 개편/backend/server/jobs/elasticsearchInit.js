const esManager = require("../utils/elasticsearch");

async function initializeElasticsearch() {
  try {
    console.log("🔍 Initializing Elasticsearch...");

    const elasticsearchUrl = (process.env.ELASTICSEARCH_URL || "").trim();
    const runtimeEnv = (process.env.NODE_ENV || process.env.ENV || "")
      .trim()
      .toLowerCase();

    if (!elasticsearchUrl && runtimeEnv === "development") {
      console.log(
        "ℹ️  ELASTICSEARCH_URL not set in development - skipping Elasticsearch and using DB LIKE fallback",
      );
      return;
    }

    const connected = await esManager.connect(elasticsearchUrl || undefined);

    if (!connected) {
      console.log(
        "⚠️  Elasticsearch unavailable - search will use DB LIKE fallback",
      );
      return;
    }

    esManager.registerIndex("crawled_items", {
      settings: {
        number_of_shards: 1,
        number_of_replicas: 0,
        analysis: {
          analyzer: {
            autocomplete: {
              type: "custom",
              tokenizer: "standard",
              filter: ["lowercase", "asciifolding"],
            },
          },
        },
      },
      mappings: {
        properties: {
          item_id: { type: "keyword" },
          title: {
            type: "text",
            analyzer: "autocomplete",
            fields: {
              keyword: { type: "keyword" },
            },
          },
          brand: {
            type: "text",
            fields: {
              keyword: { type: "keyword" },
            },
          },
          category: { type: "keyword" },
          auc_num: { type: "keyword" },
          scheduled_date: { type: "date" },
        },
      },
    });

    esManager.registerIndex("values_items", {
      settings: {
        number_of_shards: 1,
        number_of_replicas: 0,
        analysis: {
          analyzer: {
            autocomplete: {
              type: "custom",
              tokenizer: "standard",
              filter: ["lowercase", "asciifolding"],
            },
          },
        },
      },
      mappings: {
        properties: {
          item_id: { type: "keyword" },
          title: {
            type: "text",
            analyzer: "autocomplete",
            fields: {
              keyword: { type: "keyword" },
            },
          },
          brand: {
            type: "text",
            fields: {
              keyword: { type: "keyword" },
            },
          },
          category: { type: "keyword" },
          auc_num: { type: "keyword" },
          scheduled_date: { type: "date" },
        },
      },
    });

    await esManager.createIndex("crawled_items");
    await esManager.createIndex("values_items");

    console.log("✓ Elasticsearch initialization complete");
  } catch (error) {
    console.error("✗ Elasticsearch initialization failed:", error.message);
    console.log("→ Server will continue with DB LIKE search fallback");
  }
}

module.exports = {
  initializeElasticsearch,
};

