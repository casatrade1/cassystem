const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");

function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.use(
    cors({
      origin: process.env.ALLOWED_ORIGINS
        ? process.env.ALLOWED_ORIGINS.split(",")
        : true,
      credentials: true,
    }),
  );
  app.use(bodyParser.json({ limit: "50mb" }));
  app.use(bodyParser.urlencoded({ limit: "50mb", extended: true }));

  return app;
}

module.exports = {
  createApp,
};

