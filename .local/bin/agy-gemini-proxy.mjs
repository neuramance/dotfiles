import http from "node:http";
import https from "node:https";

const LISTEN_HOST = "127.0.0.1";
const LISTEN_PORT = Number(process.env.AGY_GEMINI_PROXY_PORT || 47182);
const upstreamRaw =
  process.env.AGY_GEMINI_UPSTREAM ||
  (process.env.TFY_BASE_URL &&
    `${process.env.TFY_BASE_URL.replace(/\/+$/, "")}/gemini/gemini-primary/proxy`);
if (!upstreamRaw) {
  throw new Error("Set AGY_GEMINI_UPSTREAM or TFY_BASE_URL");
}
const UPSTREAM = new URL(upstreamRaw);
const UPSTREAM_BASE_PATH = UPSTREAM.pathname.replace(/\/+$/, "");
const UPSTREAM_TIMEOUT_MS = 300_000;

const MODEL_ALIASES = new Map([
  ["gemini-3.1-flash-lite-preview", "gemini-3.1-flash-lite"],
]);

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
]);

const agent = new https.Agent({
  keepAlive: true,
  maxSockets: 64,
});

const filterHeaders = (headers) => {
  const connectionTokens = new Set(
    String(headers.connection ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP.has(lower) || connectionTokens.has(lower)) continue;
    if (value !== undefined) out[key] = value;
  }
  return out;
};

const rewritePath = (rawUrl) => {
  const queryIndex = rawUrl.indexOf("?");
  const pathname = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : rawUrl.slice(queryIndex);
  const rewritten = pathname.replace(
    /(\/models\/)([^/:?]+)/,
    (_, prefix, model) => `${prefix}${MODEL_ALIASES.get(model) ?? model}`,
  );
  return `${UPSTREAM_BASE_PATH}${rewritten}${query}`;
};

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok\n");
    return;
  }

  const headers = filterHeaders(req.headers);
  headers.host = UPSTREAM.host;

  const upstreamReq = https.request(
    {
      protocol: UPSTREAM.protocol,
      hostname: UPSTREAM.hostname,
      port: UPSTREAM.port || 443,
      method: req.method,
      path: rewritePath(req.url ?? "/"),
      headers,
      agent,
      timeout: UPSTREAM_TIMEOUT_MS,
    },
    (upstreamRes) => {
      res.writeHead(
        upstreamRes.statusCode ?? 502,
        filterHeaders(upstreamRes.headers),
      );
      res.flushHeaders();
      upstreamRes.pipe(res);
      upstreamRes.on("error", () => {
        res.destroy();
      });
    },
  );

  upstreamReq.on("timeout", () => {
    upstreamReq.destroy(new Error("Upstream timeout"));
  });

  upstreamReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: 502,
            message: `agy-gemini-proxy upstream error: ${err.message}`,
            status: "BAD_GATEWAY",
          },
        }),
      );
      return;
    }
    res.destroy();
  });

  req.on("close", () => {
    if (!req.complete) upstreamReq.destroy();
  });

  res.on("close", () => {
    if (!res.writableEnded) upstreamReq.destroy();
  });

  req.pipe(upstreamReq);
});

server.requestTimeout = 0;
server.headersTimeout = 30_000;

const shutdown = () => {
  server.close(() => {
    agent.destroy();
    process.exit(0);
  });
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

server.listen(LISTEN_PORT, LISTEN_HOST);
