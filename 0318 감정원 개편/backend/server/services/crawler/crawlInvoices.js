function createCrawlAllInvoices({ auctionConfig, DBManager, formatExecutionTime }) {
  return async function crawlAllInvoices() {
    try {
      console.log(`Starting invoice crawl at ${new Date().toISOString()}`);
      const startTime = Date.now();

      const invoicePromises = [];
      const resultsByAucNum = {};

      Object.entries(auctionConfig).forEach(([aucNum, config]) => {
        if (config.enabled && config.crawler && config.crawler.crawlInvoices) {
          invoicePromises.push(
            config.crawler
              .crawlInvoices()
              .then((invoices) => {
                resultsByAucNum[aucNum] = invoices || [];
                return invoices || [];
              })
              .catch((error) => {
                console.error(`[${config.name}] Invoice crawl failed:`, error);
                resultsByAucNum[aucNum] = [];
                return [];
              }),
          );
        }
      });

      const results = await Promise.all(invoicePromises);
      const allInvoices = results.flat();

      await DBManager.saveItems(allInvoices, "invoices");

      const endTime = Date.now();
      const executionTime = endTime - startTime;

      console.log(
        `Invoice crawl completed in ${formatExecutionTime(executionTime)}`,
      );

      return {
        ecoAucCount: resultsByAucNum[1]?.length || 0,
        brandAucCount: resultsByAucNum[2]?.length || 0,
        starAucCount: resultsByAucNum[3]?.length || 0,
        mekikiAucCount: resultsByAucNum[4]?.length || 0,
        totalCount: allInvoices.length,
        executionTime: formatExecutionTime(executionTime),
      };
    } catch (error) {
      console.error("Invoice crawling failed:", error);
      throw error;
    }
  };
}

module.exports = { createCrawlAllInvoices };

