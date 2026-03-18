const express = require("express");

const { isAdminUser } = require("./shared");

const router = express.Router();

router.get("/check-status", async (req, res) => {
  res.json({ isAdmin: isAdminUser(req.session?.user) });
});

module.exports = router;

