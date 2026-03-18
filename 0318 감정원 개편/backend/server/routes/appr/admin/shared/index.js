// routes/appr/admin/shared.js
const { pool } = require("../../../../utils/DB");
const { isAuthenticated, isAdmin } = require("../../../../utils/middleware");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { v4: uuidv4 } = require("uuid");

const {
  generateCertificateNumber,
  generateQRCode,
  processUploadedImages,
  ensureWatermarkOnExistingImages,
  isWatermarked,
  structureImageData,
} = require("../../../../utils/appr");

const {
  ensureCertificatePDF,
  createZipStream,
  DEFAULT_PDF_COORDINATES,
} = require("../../../../utils/pdfGenerator");

const { appraisalUpload } = require("./uploads/appraisal");
const { restorationUpload } = require("./uploads/restoration");
const { authenticityUpload } = require("./uploads/authenticity");
const { bannerUpload } = require("./uploads/banner");
const { normalizeImageData } = require("./normalizeImageData");

module.exports = {
  pool,
  isAuthenticated,
  isAdmin,
  multer,
  path,
  fs,
  uuidv4,
  generateCertificateNumber,
  generateQRCode,
  processUploadedImages,
  ensureWatermarkOnExistingImages,
  isWatermarked,
  structureImageData,
  ensureCertificatePDF,
  createZipStream,
  DEFAULT_PDF_COORDINATES,
  appraisalUpload,
  restorationUpload,
  authenticityUpload,
  bannerUpload,
  normalizeImageData,
};
