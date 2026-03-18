const express = require("express");
const multer = require("multer");
const controller = require("../../services/repairManagementService");

const router = express.Router();
const uploadRepairImages = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 12,
    fileSize: 20 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    if (String(file.mimetype || "").startsWith("image/")) {
      cb(null, true);
      return;
    }
    cb(new Error("이미지 파일만 업로드할 수 있습니다."));
  },
});

router.get("/cases", controller.listCases);
router.post("/cases", controller.upsertCase);
router.post(
  "/cases/:id/images",
  uploadRepairImages.array("images", 12),
  controller.uploadCaseImages,
);
router.post("/cases/:id/push-external-sheet", controller.pushExternalSheet);
router.post("/cases/:id/push-internal-sheet", controller.pushInternalSheet);
router.post("/external-sheet/push-pending", controller.pushPendingExternalSheets);

router.post("/items/:itemId/no-repair-complete", controller.noRepairComplete);
router.post("/cases/:id/sync-external-quote", controller.syncExternalQuote);
router.post("/cases/:id/accept", controller.acceptCase);
router.post("/cases/:id/mark-sent", controller.markSent);
router.post("/cases/:id/reject", controller.rejectCase);
router.post("/cases/:id/repair-complete", controller.repairComplete);
router.post("/cases/:id/ship", controller.shipCase);
router.post("/items/:itemId/stage", controller.setItemStage);

router.get("/export.csv", controller.exportCsv);

router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ ok: false, message: "이미지 파일은 20MB 이하만 업로드 가능합니다." });
    }
    return res.status(400).json({ ok: false, message: err.message || "파일 업로드 오류" });
  }
  if (err && String(err.message || "").includes("이미지 파일만")) {
    return res.status(400).json({ ok: false, message: err.message });
  }
  return next(err);
});

module.exports = router;
