const express = require("express");

function registerStaticAssets(app, { publicPath }) {
  app.use(
    express.static(publicPath, {
      setHeaders: (res) => {
        if (process.env.NODE_ENV !== "production") {
          res.setHeader(
            "Cache-Control",
            "no-store, no-cache, must-revalidate, private",
          );
          res.setHeader("Pragma", "no-cache");
          res.setHeader("Expires", "0");
        }
      },
    }),
  );
}

module.exports = {
  registerStaticAssets,
};

