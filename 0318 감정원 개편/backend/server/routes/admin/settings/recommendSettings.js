const express = require("express");

const { requireAdmin } = require("../../../utils/adminAuth");
const {
  getRecommendSettings,
  addRecommendSetting,
  updateRecommendSetting,
  updateRecommendSettingsBatch,
  deleteRecommendSetting,
  syncRecommendSettingsToItems,
} = require("../../../utils/dataUtils");

const router = express.Router();

const isAdmin = requireAdmin;

router.get("/recommend-settings", isAdmin, async (req, res) => {
  try {
    const settings = await getRecommendSettings();
    const parsedSettings = settings.map((s) => ({
      ...s,
      conditions: JSON.parse(s.conditions),
    }));
    res.json(parsedSettings);
  } catch (error) {
    console.error("Error getting recommend settings:", error);
    res.status(500).json({ message: "Error getting recommend settings" });
  }
});

router.post("/recommend-settings", isAdmin, async (req, res) => {
  try {
    const { ruleName, conditions, recommendScore } = req.body;

    if (!ruleName || !conditions || recommendScore === undefined) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    const newSetting = await addRecommendSetting(
      ruleName,
      conditions,
      recommendScore,
    );

    await syncRecommendSettingsToItems();

    res.status(201).json(newSetting);
  } catch (error) {
    console.error("Error adding recommend setting:", error);
    res.status(500).json({ message: "Error adding recommend setting" });
  }
});

router.put("/recommend-settings/batch", isAdmin, async (req, res) => {
  try {
    const { settings } = req.body;

    const results = await updateRecommendSettingsBatch(settings);

    await syncRecommendSettingsToItems();

    res.json({
      message: "Batch update completed",
      updated: results,
    });
  } catch (error) {
    console.error("Error performing batch update of recommend settings:", error);
    res.status(500).json({ message: "Error updating recommend settings" });
  }
});

router.put("/recommend-settings/:id", isAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { ruleName, conditions, recommendScore, isEnabled } = req.body;

    if (
      !ruleName ||
      !conditions ||
      recommendScore === undefined ||
      isEnabled === undefined
    ) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    const updatedSetting = await updateRecommendSetting(
      id,
      ruleName,
      conditions,
      recommendScore,
      isEnabled,
    );

    await syncRecommendSettingsToItems();

    res.json(updatedSetting);
  } catch (error) {
    console.error("Error updating recommend setting:", error);
    res.status(500).json({ message: "Error updating recommend setting" });
  }
});

router.delete("/recommend-settings/:id", isAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await deleteRecommendSetting(id);
    if (!result) {
      return res.status(404).json({ message: "Setting not found" });
    }

    await syncRecommendSettingsToItems();

    res.json({ message: "Recommend setting deleted successfully" });
  } catch (error) {
    console.error("Error deleting recommend setting:", error);
    res.status(500).json({ message: "Error deleting recommend setting" });
  }
});

module.exports = router;

