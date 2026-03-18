function getRuntimeEnv() {
  const raw = String(process.env.NODE_ENV || process.env.ENV || "")
    .trim()
    .toLowerCase();
  return raw || "production";
}

function isDevelopment() {
  return getRuntimeEnv() === "development";
}

function areBackgroundJobsEnabled() {
  const disabled = String(process.env.DISABLE_JOBS || "")
    .trim()
    .toLowerCase();
  if (disabled === "1" || disabled === "true") return false;
  return !isDevelopment();
}

module.exports = {
  getRuntimeEnv,
  isDevelopment,
  areBackgroundJobsEnabled,
};

