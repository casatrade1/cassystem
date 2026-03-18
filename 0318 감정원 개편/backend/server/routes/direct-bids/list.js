const express = require("express");
const router = express.Router();

const { pool } = require("../../utils/DB");
const { isAdminUser } = require("../../utils/adminAuth");
const { SHIPPING_STATUSES } = require("./shared");
const { listDirectBids } = require("../../services/directBids/listDirectBids");

// GET endpoint to retrieve all bids, with optional filtering
// Updated GET endpoint for direct-bids.js
router.get("/", async (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const payload = await listDirectBids({
      query: req.query,
      user: req.session.user,
      pool,
      isAdminUser,
      shippingStatuses: SHIPPING_STATUSES,
    });

    res.status(200).json(payload);
  } catch (err) {
    console.error("Error retrieving bids:", err);
    res.status(500).json({ message: "Error retrieving bids" });
  }
});

module.exports = router;
