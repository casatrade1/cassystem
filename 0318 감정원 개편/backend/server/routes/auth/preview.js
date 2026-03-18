const express = require("express");

const router = express.Router();

router.get("/preview", async (req, res) => {
  res.redirect("/productPage");
});

module.exports = router;
