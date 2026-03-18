const express = require("express");
const multer = require("multer");
const { requireAdmin } = require("../../utils/adminAuth");

const router = express.Router();

const isAdmin = requireAdmin;

const logoStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, "public/images/");
  },
  filename: function (req, file, cb) {
    cb(null, "logo.png");
  },
});

const uploadLogo = multer({ storage: logoStorage });

const guideStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, "pages/");
  },
  filename: function (req, file, cb) {
    cb(null, "guide.html");
  },
});

const uploadGuide = multer({
  storage: guideStorage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === "text/html") {
      cb(null, true);
    } else {
      cb(new Error("HTML 파일만 업로드 가능합니다."), false);
    }
  },
});

const inquiryStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, "pages/");
  },
  filename: function (req, file, cb) {
    cb(null, "inquiry.html");
  },
});

const uploadInquiry = multer({
  storage: inquiryStorage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === "text/html") {
      cb(null, true);
    } else {
      cb(new Error("HTML 파일만 업로드 가능합니다."), false);
    }
  },
});

const bidGuideStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, "pages/");
  },
  filename: function (req, file, cb) {
    cb(null, "bid-guide.html");
  },
});

const uploadBidGuide = multer({
  storage: bidGuideStorage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === "text/html") {
      cb(null, true);
    } else {
      cb(new Error("HTML 파일만 업로드 가능합니다."), false);
    }
  },
});

router.post("/upload-guide", isAdmin, uploadGuide.single("guide"), (req, res) => {
  if (req.file) {
    res.json({ message: "guide.html이 성공적으로 업로드되었습니다." });
  } else {
    res.status(400).json({ message: "guide.html 업로드에 실패했습니다." });
  }
});

router.post(
  "/upload-inquiry",
  isAdmin,
  uploadInquiry.single("inquiry"),
  (req, res) => {
    if (req.file) {
      res.json({ message: "inquiry.html이 성공적으로 업로드되었습니다." });
    } else {
      res.status(400).json({ message: "inquiry.html 업로드에 실패했습니다." });
    }
  },
);

router.post(
  "/upload-bid-guide",
  isAdmin,
  uploadBidGuide.single("bidGuide"),
  (req, res) => {
    if (req.file) {
      res.json({ message: "bid-guide.html이 성공적으로 업로드되었습니다." });
    } else {
      res
        .status(400)
        .json({ message: "bid-guide.html 업로드에 실패했습니다." });
    }
  },
);

router.post("/upload-logo", isAdmin, uploadLogo.single("logo"), (req, res) => {
  if (req.file) {
    res.json({ message: "Logo uploaded successfully" });
  } else {
    res.status(400).json({ message: "Logo upload failed" });
  }
});

module.exports = router;

