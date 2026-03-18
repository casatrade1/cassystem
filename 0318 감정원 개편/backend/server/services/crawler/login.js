async function loginAll(auctionConfig) {
  const crawlers = [];

  Object.values(auctionConfig).forEach((config) => {
    if (!config.enabled) return;
    if (config.crawler) crawlers.push(config.crawler);
    if (config.valueCrawler) crawlers.push(config.valueCrawler);
  });

  await Promise.all(crawlers.map((crawler) => crawler.login()));
}

module.exports = { loginAll };

