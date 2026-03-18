const fs = require("fs");
const path = require("path");
const util = require("util");
const crypto = require("crypto");
const { AsyncLocalStorage } = require("async_hooks");
const winston = require("winston");
const {
  sendDiscordErrorAlert,
  sendDiscordUrgentAlert,
} = require("./discordNotifier");

const { combine, timestamp, errors, splat, json } = winston.format;

const LOG_LEVEL = process.env.LOG_LEVEL || "info";
const LOG_DIR = process.env.LOG_DIR || path.join(process.cwd(), "logs");
const SERVICE_NAME = process.env.LOG_SERVICE_NAME || "casa-server";
const ENVIRONMENT = process.env.NODE_ENV || "development";
const REDACTED = "[REDACTED]";
const REQUEST_ID_HEADER = "x-request-id";
const TRACE_ID_HEADER = "x-trace-id";
const TRACEPARENT_HEADER = "traceparent";

const requestContextStore = new AsyncLocalStorage();

const SENSITIVE_KEY_PATTERNS = [
  /pass(word)?/i,
  /secret/i,
  /token/i,
  /authorization/i,
  /cookie/i,
  /session/i,
  /api[-_]?key/i,
  /private[-_]?key/i,
  /resident/i,
  /rrn/i,
  /jumin/i,
  /ssn/i,
];

const SENSITIVE_VALUE_PATTERNS = [
  /(authorization["'=:\s]+bearer\s+)[^\s",]+/gi,
  /(token["'=:\s]+)[^\s",]+/gi,
  /(password["'=:\s]+)[^\s",]+/gi,
  /(\d{6})[- ]?(\d{7})/g,
];

function ensureLogDirectory() {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  } catch (error) {
    process.stderr.write(
      `[logger] failed to create log directory (${LOG_DIR}): ${error.message}\n`,
    );
  }
}

function isSensitiveKey(key) {
  return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(String(key)));
}

function maskString(value) {
  return SENSITIVE_VALUE_PATTERNS.reduce((masked, pattern) => {
    if (pattern.source === "(\\d{6})[- ]?(\\d{7})") {
      return masked.replace(pattern, `$1-${REDACTED}`);
    }
    return masked.replace(pattern, `$1${REDACTED}`);
  }, value);
}

function sanitizeValue(value, keyHint, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (isSensitiveKey(keyHint)) return REDACTED;

  if (typeof value === "string") {
    return maskString(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: maskString(value.message || ""),
      stack: maskString(value.stack || value.message || ""),
    };
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, keyHint, seen));
  }

  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);

    const sanitizedObject = {};
    Object.entries(value).forEach(([key, nestedValue]) => {
      sanitizedObject[key] = sanitizeValue(nestedValue, key, seen);
    });
    seen.delete(value);
    return sanitizedObject;
  }

  return maskString(String(value));
}

function normalizeMessage(message) {
  if (typeof message === "string") return message;
  if (message instanceof Error) return message.message || "Error";
  return util.inspect(message, { depth: 4, breakLength: 120 });
}

function extractRequestUserId(req) {
  if (req.user?.id !== undefined && req.user?.id !== null) {
    return req.user.id;
  }

  if (req.session?.user?.id !== undefined && req.session?.user?.id !== null) {
    return req.session.user.id;
  }

  return null;
}

function extractTraceIdFromTraceparent(value) {
  if (!value || typeof value !== "string") return null;
  const parts = value.trim().split("-");
  return parts.length >= 4 ? parts[1] : null;
}

function buildRequestContext(req) {
  const requestId =
    req.get(REQUEST_ID_HEADER) || req.headers[REQUEST_ID_HEADER] || crypto.randomUUID();
  const traceId =
    req.get(TRACE_ID_HEADER) ||
    extractTraceIdFromTraceparent(req.get(TRACEPARENT_HEADER)) ||
    requestId;

  return {
    request_id: requestId,
    trace_id: traceId,
    user_id: extractRequestUserId(req),
  };
}

const structuredLogFormat = winston.format((info) => {
  const requestContext = requestContextStore.getStore() || {};
  const normalized = { ...info };

  normalized.timestamp = normalized.timestamp || new Date().toISOString();
  normalized.level = normalized.level || "info";
  normalized.service = normalized.service || SERVICE_NAME;
  normalized.env = normalized.env || ENVIRONMENT;
  normalized.message = normalizeMessage(normalized.message);

  if (normalized.request_id === undefined && requestContext.request_id) {
    normalized.request_id = requestContext.request_id;
  }
  if (normalized.trace_id === undefined && requestContext.trace_id) {
    normalized.trace_id = requestContext.trace_id;
  }
  if (normalized.user_id === undefined && requestContext.user_id !== undefined) {
    normalized.user_id = requestContext.user_id;
  }

  if (normalized.requestId !== undefined && normalized.request_id === undefined) {
    normalized.request_id = normalized.requestId;
  }
  if (normalized.traceId !== undefined && normalized.trace_id === undefined) {
    normalized.trace_id = normalized.traceId;
  }
  if (normalized.userId !== undefined && normalized.user_id === undefined) {
    normalized.user_id = normalized.userId;
  }

  const errorStack =
    normalized.error_stack ||
    normalized.stack ||
    normalized.error?.stack ||
    null;
  if (errorStack) {
    normalized.error_stack = errorStack;
  }

  if (normalized.user_id === undefined) {
    normalized.user_id = null;
  }
  if (normalized.request_id === undefined) {
    normalized.request_id = null;
  }
  if (normalized.trace_id === undefined) {
    normalized.trace_id = null;
  }

  delete normalized.requestId;
  delete normalized.traceId;
  delete normalized.userId;
  delete normalized.stack;

  const sanitized = sanitizeValue(normalized);
  return sanitized;
})();

ensureLogDirectory();

const jsonFormat = combine(
  timestamp(),
  errors({ stack: true }),
  splat(),
  structuredLogFormat,
  json(),
);

const logger = winston.createLogger({
  level: LOG_LEVEL,
  defaultMeta: {
    service: SERVICE_NAME,
    env: ENVIRONMENT,
  },
  transports: [
    new winston.transports.Console({ format: jsonFormat }),
    new winston.transports.File({
      filename: path.join(LOG_DIR, "error.log"),
      level: "error",
      format: jsonFormat,
      maxsize: 10 * 1024 * 1024,
      maxFiles: 10,
    }),
    new winston.transports.File({
      filename: path.join(LOG_DIR, "combined.log"),
      format: jsonFormat,
      maxsize: 20 * 1024 * 1024,
      maxFiles: 10,
    }),
  ],
});

function withRequestContext(req, res, next) {
  const requestContext = buildRequestContext(req);
  req.requestId = requestContext.request_id;
  req.traceId = requestContext.trace_id;

  res.setHeader("X-Request-ID", requestContext.request_id);
  res.setHeader("X-Trace-ID", requestContext.trace_id);

  requestContextStore.run(requestContext, () => {
    next();
  });
}

function toLogString(value) {
  if (value instanceof Error) return value.stack || value.message;
  if (typeof value === "string") return value;
  return util.inspect(value, { depth: 4, breakLength: 120 });
}

function normalizeArgs(args) {
  return args.map(toLogString).join(" ");
}

function requestLoggerMiddleware(req, res, next) {
  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const statusCode = res.statusCode;
    const level =
      statusCode >= 500 ? "error" : statusCode >= 400 ? "warn" : "info";

    logger.log({
      level,
      message: "HTTP request",
      request_id: req.requestId || null,
      trace_id: req.traceId || req.requestId || null,
      user_id: extractRequestUserId(req),
      http_method: req.method,
      url: req.originalUrl || req.url,
      status_code: statusCode,
      duration_ms: Number(durationMs.toFixed(2)),
      ip: req.ip,
      user_agent: req.get("user-agent") || "",
      referer: req.get("referer") || "",
    });
  });

  next();
}

let consoleBridgeInstalled = false;

function installConsoleBridge() {
  if (consoleBridgeInstalled) return;
  consoleBridgeInstalled = true;

  const methodLevelMap = {
    log: "info",
    info: "info",
    warn: "warn",
    error: "error",
  };

  Object.entries(methodLevelMap).forEach(([method, level]) => {
    const original = console[method].bind(console);

    console[method] = (...args) => {
      try {
        const message = normalizeArgs(args);
        logger.log({ level, message });
        if (level === "error") {
          void sendDiscordErrorAlert({
            title: "Console Error",
            message,
            level: "error",
          });
        }
      } catch (bridgeError) {
        original(...args);
        process.stderr.write(
          `[logger] console bridge failed: ${bridgeError.message}\n`,
        );
      }
    };
  });
}

let processHandlersInstalled = false;

function installProcessErrorHandlers() {
  if (processHandlersInstalled) return;
  processHandlersInstalled = true;

  process.on("uncaughtException", (error) => {
    const message = error?.stack || error?.message || String(error);
    logger.error("uncaughtException", {
      error_stack: message,
    });
    void sendDiscordErrorAlert({
      title: "Uncaught Exception",
      message,
      level: "error",
    });
    void sendDiscordUrgentAlert({
      title: "Service Fatal Exception",
      message,
      metadata: { source: "uncaughtException" },
    });
  });

  process.on("unhandledRejection", (reason) => {
    const message =
      reason instanceof Error
        ? reason.stack || reason.message
        : normalizeArgs([reason]);
    logger.error("unhandledRejection", {
      error_stack: message,
    });
    void sendDiscordErrorAlert({
      title: "Unhandled Rejection",
      message,
      level: "error",
    });
  });
}

module.exports = {
  logger,
  withRequestContext,
  requestLoggerMiddleware,
  installConsoleBridge,
  installProcessErrorHandlers,
  getRequestContext: () => requestContextStore.getStore() || {},
};
