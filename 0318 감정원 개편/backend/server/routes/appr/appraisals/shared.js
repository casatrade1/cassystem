const { pool } = require("../../../utils/DB");
const { isAuthenticated, isAdmin } = require("../../../utils/middleware");
const { v4: uuidv4 } = require("uuid");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { generateCertificateNumber } = require("../../../utils/appr");

function escapeRegExp(text) {
  return String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeDisplayModelName(brand, modelName) {
  const safeBrand = (brand || "").toString().trim();
  let safeModel = (modelName || "").toString();

  safeModel = safeModel.replace(/[□■◆◇]/g, " ").replace(/\s+/g, " ").trim();
  if (!safeModel) return "";

  safeModel = safeModel.split("/")[0].trim();
  safeModel = safeModel.split(",")[0].trim();

  if (safeBrand) {
    const brandPattern = new RegExp(
      `^(?:${escapeRegExp(safeBrand)}\\s*)+`,
      "i",
    );
    safeModel = safeModel.replace(brandPattern, "").trim();

    const brandWords = safeBrand.split(/\s+/);
    const brandTail = brandWords[brandWords.length - 1];
    if (brandTail) {
      const logoPattern = new RegExp(
        `\\b${escapeRegExp(brandTail)}\\s+logo\\b.*$`,
        "i",
      );
      safeModel = safeModel.replace(logoPattern, "").trim();
    }
  }

  safeModel = safeModel
    .replace(/\s+/g, " ")
    .replace(/(\b[^\s]+\b)\s+\1$/i, "$1")
    .trim();

  return safeModel;
}

// Multer 설정 - 감정 이미지 저장
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const dir = "public/images/appraisals";
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + "-" + uuidv4();
    cb(null, "appraisal-" + uniqueSuffix + path.extname(file.originalname));
  },
});

const upload = multer({
  storage: storage,
  limits: { fileSize: Infinity },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(
        new Error("유효하지 않은 파일 형식입니다. 이미지만 업로드 가능합니다."),
        false,
      );
    }
  },
});

module.exports = {
  pool,
  isAuthenticated,
  isAdmin,
  uuidv4,
  multer,
  path,
  fs,
  generateCertificateNumber,
  sanitizeDisplayModelName,
  storage,
  upload,
};
