const fs = require("fs");
const path = require("path");
const swaggerUi = require("swagger-ui-express");
const listEndpoints = require("express-list-endpoints");

function normalizeOpenApiPath(rawPath) {
  return rawPath
    .replace(/:([A-Za-z0-9_]+)\([^/]+\)/g, "{$1}")
    .replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function inferAudience(pathname) {
  if (pathname.startsWith("/api/appr")) return "appr";
  if (pathname.startsWith("/api/shipping")) {
    return pathname.startsWith("/api/shipping/my") ? "public" : "admin";
  }
  if (pathname.startsWith("/api/wms")) return "admin";
  if (pathname.startsWith("/api/repair-management")) return "admin";
  if (pathname.startsWith("/api/popbill/admin")) return "admin";
  if (pathname.startsWith("/api/deposits/admin")) return "admin";
  if (pathname.startsWith("/api/bid-results/admin")) return "admin";
  if (
    pathname.includes("/admin") ||
    pathname.startsWith("/api/dashboard") ||
    pathname.startsWith("/api/metrics") ||
    pathname.startsWith("/api/crawler")
  ) {
    return "admin";
  }
  return "public";
}

function inferTag(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "api") return "api";
  if (segments[1] === "appr" && segments[2]) return `appr-${segments[2]}`;
  return segments[1] || "api";
}

function listRouteFiles(dir) {
  const out = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listRouteFiles(fullPath));
      continue;
    }
    if (entry.isFile() && fullPath.endsWith(".js")) out.push(fullPath);
  }
  return out;
}

function toUniqueArray(values) {
  return [...new Set(values)].sort();
}

function extractNamesFromObjectLiteral(raw) {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/=.*$/, "").trim())
    .map((s) => s.replace(/:.*/, "").trim())
    .filter(Boolean)
    .filter((s) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(s));
}

function extractFieldsFromBlock(block) {
  const queryFields = [];
  const bodyFields = [];
  const paramsFields = [];

  for (const m of block.matchAll(/req\.query\.([A-Za-z0-9_]+)/g)) {
    queryFields.push(m[1]);
  }
  for (const m of block.matchAll(/req\.body\.([A-Za-z0-9_]+)/g)) {
    bodyFields.push(m[1]);
  }
  for (const m of block.matchAll(/req\.params\.([A-Za-z0-9_]+)/g)) {
    paramsFields.push(m[1]);
  }

  for (const m of block.matchAll(
    /const\s*\{\s*([^}]+)\s*\}\s*=\s*req\.query\s*;?/g,
  )) {
    queryFields.push(...extractNamesFromObjectLiteral(m[1]));
  }
  for (const m of block.matchAll(
    /const\s*\{\s*([^}]+)\s*\}\s*=\s*req\.body\s*;?/g,
  )) {
    bodyFields.push(...extractNamesFromObjectLiteral(m[1]));
  }
  for (const m of block.matchAll(
    /const\s*\{\s*([^}]+)\s*\}\s*=\s*req\.params\s*;?/g,
  )) {
    paramsFields.push(...extractNamesFromObjectLiteral(m[1]));
  }

  return {
    queryFields: toUniqueArray(queryFields),
    bodyFields: toUniqueArray(bodyFields),
    paramsFields: toUniqueArray(paramsFields),
  };
}

function extractLeadingComment(source, routeStartIdx) {
  const lookback = source.slice(Math.max(0, routeStartIdx - 300), routeStartIdx);
  const lines = lookback.split("\n").slice(-8).map((l) => l.trim());
  const commentLines = lines
    .filter((l) => l.startsWith("//"))
    .map((l) => l.replace(/^\/\/\s?/, ""));
  if (commentLines.length) return commentLines.join(" ");

  const blockMatch = lookback.match(/\/\*\*?([\s\S]*?)\*\/\s*$/);
  if (!blockMatch) return null;
  return blockMatch[1]
    .split("\n")
    .map((l) => l.replace(/^\s*\*\s?/, "").trim())
    .filter(Boolean)
    .join(" ");
}

function collectRouteHints() {
  const routesRoot = path.join(__dirname, "..", "routes");
  const routeFiles = listRouteFiles(routesRoot);
  const hints = [];

  const routeRegex =
    /router\.(get|post|put|patch|delete)\(\s*["'`](.+?)["'`]\s*,/g;

  for (const file of routeFiles) {
    const source = fs.readFileSync(file, "utf8");
    const matches = [...source.matchAll(routeRegex)];
    if (!matches.length) continue;

    for (let i = 0; i < matches.length; i += 1) {
      const current = matches[i];
      const next = matches[i + 1];
      const method = current[1].toUpperCase();
      const localPath = normalizeOpenApiPath(current[2]);
      const start = current.index || 0;
      const end = next?.index || source.length;
      const block = source.slice(start, end);
      const fields = extractFieldsFromBlock(block);
      const description = extractLeadingComment(source, start);

      hints.push({
        file,
        method,
        localPath,
        description,
        ...fields,
      });
    }
  }

  return hints;
}

function scoreHintMatch(hint, method, pathname) {
  if (hint.method !== method) return -1;
  if (hint.localPath === pathname) return 10_000 + hint.localPath.length;
  if (pathname.endsWith(hint.localPath)) return 1_000 + hint.localPath.length;
  return -1;
}

function findBestHint(hints, method, pathname) {
  let best = null;
  let bestScore = -1;
  for (const hint of hints) {
    const score = scoreHintMatch(hint, method, pathname);
    if (score > bestScore) {
      bestScore = score;
      best = hint;
    }
  }
  return best;
}

function extractPathParameters(pathname) {
  const matches = pathname.match(/\{([A-Za-z0-9_]+)\}/g) || [];
  return matches.map((param) => {
    const name = param.slice(1, -1);
    return {
      name,
      in: "path",
      required: true,
      schema: { type: "string" },
      description: `Path parameter: ${name}`,
    };
  });
}

function buildParameterSchemas(pathname, hint) {
  const pathParams = extractPathParameters(pathname);
  const pathParamNames = new Set(pathParams.map((p) => p.name));

  const queryParams = (hint?.queryFields || []).map((name) => ({
    name,
    in: "query",
    required: false,
    schema: { type: "string" },
    description: `Query parameter: ${name}`,
  }));

  const extraParams = (hint?.paramsFields || [])
    .filter((name) => !pathParamNames.has(name))
    .map((name) => ({
      name,
      in: "query",
      required: false,
      schema: { type: "string" },
      description: `Possible parameter: ${name}`,
    }));

  return [...pathParams, ...queryParams, ...extraParams];
}

function buildRequestBodySchema(method, hint) {
  const normalizedMethod = method.toLowerCase();
  const isWriteMethod = ["post", "put", "patch"].includes(normalizedMethod);
  if (!isWriteMethod) return null;

  const bodyFields = hint?.bodyFields || [];
  if (!bodyFields.length) {
    return {
      required: true,
      content: {
        "application/json": {
          schema: { type: "object", additionalProperties: true },
        },
      },
    };
  }

  const properties = {};
  for (const field of bodyFields) {
    properties[field] = { type: "string" };
  }

  return {
    required: true,
    content: {
      "application/json": {
        schema: {
          type: "object",
          properties,
          additionalProperties: true,
        },
      },
    },
  };
}

function buildOperation({ method, pathname, hints }) {
  const normalizedMethod = method.toLowerCase();
  const audience = inferAudience(pathname);
  const titlePrefix =
    audience === "admin" ? "Admin" : audience === "appr" ? "Appr" : "Public";
  const hint = findBestHint(hints, method, pathname);
  const parameters = buildParameterSchemas(pathname, hint);
  const requestBody = buildRequestBodySchema(method, hint);

  return {
    tags: [inferTag(pathname), audience],
    operationId: `${normalizedMethod}_${pathname
      .replace(/[^a-zA-Z0-9]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")}`,
    summary: `${titlePrefix} ${method} ${pathname}`,
    description:
      hint?.description ||
      "코드 분석 기반으로 생성된 설명입니다. 필요 시 업무 용어로 보강하세요.",
    parameters,
    ...(requestBody ? { requestBody } : {}),
    security: [{ cookieAuth: [] }],
    responses: {
      200: { description: "Success" },
      400: { description: "Bad Request" },
      401: { description: "Unauthorized" },
      403: { description: "Forbidden" },
      500: { description: "Internal Server Error" },
    },
  };
}

function buildPaths(app) {
  const endpoints = listEndpoints(app)
    .filter((endpoint) => endpoint.path.startsWith("/api"))
    .filter((endpoint) => !endpoint.path.startsWith("/api-docs"));

  const hints = collectRouteHints();
  const paths = {};
  for (const endpoint of endpoints) {
    const openApiPath = normalizeOpenApiPath(endpoint.path);
    if (!paths[openApiPath]) paths[openApiPath] = {};

    for (const method of endpoint.methods) {
      const normalizedMethod = method.toLowerCase();
      paths[openApiPath][normalizedMethod] = buildOperation({
        method,
        pathname: openApiPath,
        hints,
      });
    }
  }
  return paths;
}

function filterPathsByAudience(allPaths, audience) {
  if (audience === "all") return allPaths;
  const filtered = {};
  for (const [pathname, methods] of Object.entries(allPaths)) {
    const methodEntries = Object.entries(methods).filter(([, operation]) =>
      Array.isArray(operation.tags) ? operation.tags.includes(audience) : false,
    );
    if (methodEntries.length) {
      filtered[pathname] = Object.fromEntries(methodEntries);
    }
  }
  return filtered;
}

function buildOpenApiSpec({ paths, port, audience }) {
  const titles = {
    all: "CasaTrade API",
    public: "CasaTrade Public API",
    admin: "CasaTrade Admin API",
    appr: "CasaTrade Appr API",
  };
  const descriptions = {
    all: "전체 API 문서 (public/admin/appr 통합)",
    public: "일반 사용자 대상 API 문서",
    admin: "운영/관리자 대상 API 문서",
    appr: "감정(appr) 시스템 API 문서",
  };

  return {
    openapi: "3.0.3",
    info: {
      title: titles[audience],
      version: process.env.npm_package_version || "1.0.0",
      description: descriptions[audience],
    },
    servers: [
      {
        url: process.env.SWAGGER_SERVER_URL || `http://localhost:${port}`,
      },
    ],
    components: {
      securitySchemes: {
        cookieAuth: {
          type: "apiKey",
          in: "cookie",
          name: "connect.sid",
        },
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
      },
    },
    tags: [
      { name: "public", description: "일반 사용자 API" },
      { name: "admin", description: "관리자 API" },
      { name: "appr", description: "감정 시스템 API" },
    ],
    paths: filterPathsByAudience(paths, audience),
  };
}

function registerSwagger(app, { port }) {
  const paths = buildPaths(app);
  const allSpec = buildOpenApiSpec({ paths, port, audience: "all" });
  const publicSpec = buildOpenApiSpec({ paths, port, audience: "public" });
  const adminSpec = buildOpenApiSpec({ paths, port, audience: "admin" });
  const apprSpec = buildOpenApiSpec({ paths, port, audience: "appr" });

  const swaggerUsername = process.env.SWAGGER_DOCS_USER || "swagger";
  const swaggerPassword = process.env.SWAGGER_DOCS_PASSWORD;
  const protectSwagger = (req, res, next) => {
    if (!swaggerPassword) return next();

    const authHeader = req.headers.authorization || "";
    const [scheme, encoded] = authHeader.split(" ");
    if (scheme !== "Basic" || !encoded) {
      res.set("WWW-Authenticate", 'Basic realm="Swagger Docs"');
      return res.status(401).send("Swagger auth required");
    }

    const [username, password] = Buffer.from(encoded, "base64")
      .toString("utf8")
      .split(":");

    if (username !== swaggerUsername || password !== swaggerPassword) {
      res.set("WWW-Authenticate", 'Basic realm="Swagger Docs"');
      return res.status(401).send("Invalid swagger credentials");
    }

    return next();
  };

  app.get("/api-docs.json", protectSwagger, (req, res) => res.json(allSpec));
  app.get("/api-docs/public.json", protectSwagger, (req, res) =>
    res.json(publicSpec),
  );
  app.get("/api-docs/admin.json", protectSwagger, (req, res) =>
    res.json(adminSpec),
  );
  app.get("/api-docs/appr.json", protectSwagger, (req, res) =>
    res.json(apprSpec),
  );

  app.get("/api-docs", protectSwagger, (req, res) => {
    res.type("html").send(`
      <html>
        <body style="font-family: sans-serif; padding: 20px;">
          <h2>CasaTrade Swagger Docs</h2>
          <ul>
            <li><a href="/api-docs/all">All API</a></li>
            <li><a href="/api-docs/public">Public API</a></li>
            <li><a href="/api-docs/admin">Admin API</a></li>
            <li><a href="/api-docs/appr">Appr API</a></li>
          </ul>
        </body>
      </html>
    `);
  });

  app.use(
    "/api-docs/all",
    protectSwagger,
    swaggerUi.serveFiles(allSpec),
    swaggerUi.setup(allSpec),
  );
  app.use(
    "/api-docs/public",
    protectSwagger,
    swaggerUi.serveFiles(publicSpec),
    swaggerUi.setup(publicSpec),
  );
  app.use(
    "/api-docs/admin",
    protectSwagger,
    swaggerUi.serveFiles(adminSpec),
    swaggerUi.setup(adminSpec),
  );
  app.use(
    "/api-docs/appr",
    protectSwagger,
    swaggerUi.serveFiles(apprSpec),
    swaggerUi.setup(apprSpec),
  );
}

module.exports = {
  registerSwagger,
};
