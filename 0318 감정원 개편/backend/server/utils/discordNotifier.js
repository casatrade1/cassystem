const axios = require("axios");

const WEBHOOK_BY_CHANNEL = {
  error: (process.env.DISCORD_WEBHOOK_URL_ERROR || "").trim(),
  urgent: (process.env.DISCORD_WEBHOOK_URL_URGENT || "").trim(),
  deploy: (process.env.DISCORD_WEBHOOK_URL_DEPLOY || "").trim(),
};
const LEGACY_DEFAULT_WEBHOOK_URL = (
  process.env.DISCORD_WEBHOOK_URL || ""
).trim();
const DEFAULT_MIN_INTERVAL_MS = Number(
  process.env.DISCORD_ALERT_MIN_INTERVAL_MS || 60000,
);

const cooldownMap = new Map();
let cleanupCounter = 0;

function shouldSkipByCooldown(key, minIntervalMs) {
  if (!key || minIntervalMs <= 0) return false;

  const now = Date.now();
  const last = cooldownMap.get(key);
  if (typeof last === "number" && now - last < minIntervalMs) return true;

  cooldownMap.set(key, now);
  cleanupCounter += 1;

  if (cleanupCounter % 100 === 0) {
    for (const [savedKey, ts] of cooldownMap.entries()) {
      if (now - ts > minIntervalMs * 10) cooldownMap.delete(savedKey);
    }
  }

  return false;
}

async function sendDiscordWebhook({
  channel = "error",
  webhookUrl,
  content,
  embeds,
  username,
  avatar_url,
  allowed_mentions,
  timeoutMs = 5000,
  dedupeKey,
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
}) {
  const resolvedWebhookUrl =
    webhookUrl ||
    WEBHOOK_BY_CHANNEL[channel] ||
    (channel === "error" ? LEGACY_DEFAULT_WEBHOOK_URL : "");

  if (!["error", "urgent", "deploy"].includes(channel)) {
    process.stderr.write(`[discord-webhook] unknown channel: ${channel}\n`);
  }

  if (!resolvedWebhookUrl) return false;
  if (!content && (!Array.isArray(embeds) || embeds.length === 0)) return false;

  const scopedDedupeKey = dedupeKey ? `${channel}:${dedupeKey}` : dedupeKey;
  if (shouldSkipByCooldown(scopedDedupeKey, minIntervalMs)) return false;

  const payload = {};
  if (content) payload.content = String(content).slice(0, 2000);
  if (Array.isArray(embeds) && embeds.length > 0) payload.embeds = embeds;
  if (username) payload.username = String(username).slice(0, 80);
  if (avatar_url) payload.avatar_url = avatar_url;
  if (allowed_mentions) payload.allowed_mentions = allowed_mentions;

  try {
    await axios.post(resolvedWebhookUrl, payload, { timeout: timeoutMs });
    return true;
  } catch (error) {
    process.stderr.write(
      `[discord-webhook] failed to send: ${error.message || String(error)}\n`,
    );
    return false;
  }
}

async function sendDiscordErrorAlert({
  channel = "error",
  title = "Server Error",
  message,
  level = "error",
  metadata = {},
  webhookUrl,
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
}) {
  const safeMessage = String(message || "").slice(0, 1500) || "No details";
  const dedupeKey = `${level}:${title}:${safeMessage.slice(0, 240)}`;

  const fields = Object.entries(metadata)
    .filter(([, v]) => v !== undefined && v !== null && String(v).length > 0)
    .slice(0, 8)
    .map(([name, value]) => ({
      name: String(name).slice(0, 256),
      value: `\`${String(value).slice(0, 1024)}\``,
      inline: true,
    }));

  return sendDiscordWebhook({
    channel,
    webhookUrl,
    username: "Casa Server Alert",
    dedupeKey,
    minIntervalMs,
    embeds: [
      {
        title: String(title).slice(0, 256),
        description: `\`\`\`\n${safeMessage}\n\`\`\``,
        color: level === "warn" ? 16763904 : 15158332,
        timestamp: new Date().toISOString(),
        fields,
      },
    ],
  });
}

async function sendDiscordUrgentAlert({
  title = "Urgent Alert",
  message,
  metadata = {},
  webhookUrl,
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
}) {
  return sendDiscordErrorAlert({
    channel: "urgent",
    title,
    message,
    level: "error",
    metadata,
    webhookUrl,
    minIntervalMs,
  });
}

async function sendDiscordDeployAlert({
  title = "Deploy Alert",
  message,
  metadata = {},
  webhookUrl,
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
}) {
  return sendDiscordErrorAlert({
    channel: "deploy",
    title,
    message,
    level: "error",
    metadata,
    webhookUrl,
    minIntervalMs,
  });
}

module.exports = {
  sendDiscordWebhook,
  sendDiscordErrorAlert,
  sendDiscordUrgentAlert,
  sendDiscordDeployAlert,
};
