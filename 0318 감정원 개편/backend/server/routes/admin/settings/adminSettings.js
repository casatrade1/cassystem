const express = require("express");

const { getAdminSettings, updateAdminSettings } = require("../../../utils/adminDB");
const { requireAdmin } = require("../../../utils/adminAuth");

const router = express.Router();

const isAdmin = requireAdmin;

router.get("/settings", async (req, res) => {
  try {
    const settings = await getAdminSettings();
    res.json(settings);
  } catch (error) {
    console.error("Error getting admin settings:", error);
    res.status(500).json({ message: "Error getting admin settings" });
  }
});

router.post("/settings", isAdmin, async (req, res) => {
  try {
    const settings = {};
    if (req.body.crawlSchedule !== undefined)
      settings.crawlSchedule = req.body.crawlSchedule;
    if (req.body.requireLoginForFeatures !== undefined)
      settings.requireLoginForFeatures = req.body.requireLoginForFeatures;

    await updateAdminSettings(settings);
    res.json({ message: "Settings updated successfully" });
  } catch (error) {
    console.error("Error updating admin settings:", error);
    res.status(500).json({ message: "Error updating admin settings" });
  }
});

module.exports = router;

