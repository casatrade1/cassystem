const { v4: uuidv4 } = require("uuid");
const sharp = require("sharp");
const { S3Client, PutObjectCommand } = require("@aws-sdk/client-s3");

const { pool, ensureRepairTables } = require("../db");

const AWS_REGION = process.env.AWS_REGION || "ap-northeast-2";
const S3_BUCKET_NAME = String(process.env.S3_BUCKET_NAME || "").trim();
const CLOUDFRONT_DOMAIN = String(process.env.CLOUDFRONT_DOMAIN || "").trim();
const S3_IMAGE_KEY_PREFIX = String(process.env.S3_IMAGE_KEY_PREFIX || "")
  .trim()
  .replace(/^\/+|\/+$/g, "");

let s3Client = null;

function getS3Client() {
  if (s3Client) return s3Client;
  if (!S3_BUCKET_NAME) return null;
  s3Client = new S3Client({
    region: AWS_REGION,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  });
  return s3Client;
}

function buildPublicUrl(s3Key) {
  if (CLOUDFRONT_DOMAIN) {
    return `https://${CLOUDFRONT_DOMAIN}/${s3Key}`;
  }
  return `https://${S3_BUCKET_NAME}.s3.${AWS_REGION}.amazonaws.com/${s3Key}`;
}

function parseImageUrlList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v || "").trim()).filter(Boolean);
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((v) => String(v || "").trim()).filter(Boolean);
  } catch (_) {
    return [];
  }
}

function buildRepairS3Key(ext = "webp") {
  const month = new Date().toISOString().slice(0, 7);
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const name = `${ts}_${uuidv4()}.${ext}`;
  const baseKey = `repair/${month}/${name}`;
  return S3_IMAGE_KEY_PREFIX ? `${S3_IMAGE_KEY_PREFIX}/${baseKey}` : baseKey;
}

async function uploadCaseImages(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const caseId = Number(req.params?.id || 0);
    if (!caseId) {
      return res.status(400).json({ ok: false, message: "case id가 필요합니다." });
    }

    const files = Array.isArray(req.files) ? req.files : [];
    if (!files.length) {
      return res.status(400).json({ ok: false, message: "업로드할 이미지가 없습니다." });
    }

    const client = getS3Client();
    if (!client) {
      return res.status(500).json({
        ok: false,
        message: "S3 설정이 없어 이미지를 업로드할 수 없습니다.",
      });
    }

    await conn.beginTransaction();
    const [rows] = await conn.query(
      `
      SELECT id, repair_images
      FROM wms_repair_cases
      WHERE id = ?
      LIMIT 1
      FOR UPDATE
      `,
      [caseId],
    );
    const row = rows[0] || null;
    if (!row) {
      await conn.rollback();
      return res.status(404).json({ ok: false, message: "수선건을 찾을 수 없습니다." });
    }

    const uploadedUrls = [];
    for (const file of files) {
      const normalized = await sharp(file.buffer)
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 92 })
        .toBuffer();
      const s3Key = buildRepairS3Key("webp");
      await client.send(
        new PutObjectCommand({
          Bucket: S3_BUCKET_NAME,
          Key: s3Key,
          Body: normalized,
          ContentType: "image/webp",
          CacheControl: "max-age=31536000, immutable",
        }),
      );
      uploadedUrls.push(buildPublicUrl(s3Key));
    }

    const existingUrls = parseImageUrlList(row.repair_images);
    const mergedUrls = [...existingUrls, ...uploadedUrls];
    const loginId = String(req.session?.user?.login_id || "admin");

    await conn.query(
      `
      UPDATE wms_repair_cases
      SET repair_images = ?,
          updated_by = ?,
          updated_at = NOW()
      WHERE id = ?
      `,
      [JSON.stringify(mergedUrls), loginId, caseId],
    );

    await conn.commit();
    return res.json({
      ok: true,
      message: `${uploadedUrls.length}장의 수선 사진을 업로드했습니다.`,
      result: {
        caseId,
        uploaded: uploadedUrls,
        repairImages: mergedUrls,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair case image upload error:", error);
    return res.status(500).json({ ok: false, message: "수선 사진 업로드 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  uploadCaseImages,
};
