const path = require("path");
const fs = require("fs");

function registerFaviconRoute(app, { projectRoot }) {
  app.use("/favicon.ico", (req, res) => {
    const host = req.headers.host;
    let faviconPath;

    if (host === "cassystem.com" || host === "www.cassystem.com") {
      faviconPath = path.join(
        projectRoot,
        "public",
        "images",
        "favicon-cassystem.png",
      );
    } else {
      faviconPath = path.join(
        projectRoot,
        "public",
        "images",
        "favicon-casastrade.png",
      );
    }

    if (fs.existsSync(faviconPath)) {
      res.sendFile(faviconPath);
    } else {
      res.sendFile(path.join(projectRoot, "public", "images", "favicon.png"));
    }
  });
}

module.exports = {
  registerFaviconRoute,
};

