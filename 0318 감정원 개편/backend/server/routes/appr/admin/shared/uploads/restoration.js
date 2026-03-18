const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { v4: uuidv4 } = require("uuid");

// Multer 설정 - 복원 서비스 이미지 저장
const restorationStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    const dir = "public/images/restorations";
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + "-" + uuidv4();
    cb(null, "restoration-" + uniqueSuffix + path.extname(file.originalname));
  },
});

const restorationUpload = multer({
  storage: restorationStorage,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB 제한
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

module.exports = { restorationUpload };
