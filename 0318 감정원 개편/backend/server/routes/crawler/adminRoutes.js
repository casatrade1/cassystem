function registerCrawlerAdminRoutes(router, deps) {
  const {
    isAdmin,
    crawlAll,
    crawlAllValues,
    crawlAllInvoices,
    getCrawlStatusSnapshot,
    overwriteValuesFinalPriceFromLiveBids,
    reindexElasticsearch,
    isGlobalBusy,
  } = deps;

  router.get("/crawl", isAdmin, async (req, res) => {
    try {
      await crawlAll();

      res.json({
        message: "Crawling and image processing completed successfully",
      });
    } catch (error) {
      console.error("Crawling error:", error);
      res.status(500).json({ message: "Error during crawling" });
    }
  });

  router.get("/crawl-values", isAdmin, async (req, res) => {
    try {
      const aucNums = req.query.auc_num
        ? req.query.auc_num.split(",").map((num) => parseInt(num.trim()))
        : [];

      const monthsInput = req.query.months
        ? req.query.months.split(",").map((m) => parseInt(m.trim()))
        : [];

      const result = await crawlAllValues({
        aucNums,
        months: monthsInput,
      });

      res.json({
        message: "Value crawling completed successfully",
        result,
      });
    } catch (error) {
      console.error("Value crawling error:", error);
      res.status(500).json({
        message: "Error during value crawling",
        error: error.message,
      });
    }
  });

  router.get("/crawl-status", isAdmin, (req, res) => {
    try {
      res.json(getCrawlStatusSnapshot());
    } catch (error) {
      console.error("Crawling status error:", error);
      res.status(500).json({ message: "Error getting crawling status" });
    }
  });

  router.get("/crawl-invoices", isAdmin, async (req, res) => {
    try {
      const result = await crawlAllInvoices();

      res.json({
        message: "Invoice crawling completed successfully",
        stats: result,
      });
    } catch (error) {
      console.error("Invoice crawling error:", error);
      res.status(500).json({
        message: "Error during invoice crawling",
        error: error.message,
      });
    }
  });

  router.post("/overwrite-values-final-price", isAdmin, async (req, res) => {
    try {
      if (isGlobalBusy()) {
        return res.status(409).json({
          message: "Crawling in progress. Please try again after crawling ends.",
        });
      }

      const stats = await overwriteValuesFinalPriceFromLiveBids();

      if (stats.updatedCount > 0) {
        await reindexElasticsearch("values_items");
      }

      res.json({
        message:
          "values_items.final_price overwritten from live_bids.winning_price (completed/shipped)",
        stats,
      });
    } catch (error) {
      console.error("Overwrite values final_price error:", error);
      res.status(500).json({
        message: "Error overwriting values final_price",
        error: error.message,
      });
    }
  });

}

module.exports = { registerCrawlerAdminRoutes };
