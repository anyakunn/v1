#!/usr/bin/env node
/**
 * Claude Terminal Browser — zero-dependency Node proxy & static server (Node 18+).
 *
 *   node server.js                      # http://localhost:8787
 *   OPENROUTER_API_KEY=sk-or-... node server.js   # key stays on the server
 *   ANTHROPIC_API_KEY=sk-ant-... node server.js
 *
 * Routes:
 *   POST /api/openrouter  -> https://openrouter.ai/api/v1/chat/completions (SSE passthrough)
 *   POST /api/anthropic   -> https://api.anthropic.com/v1/messages         (SSE passthrough)
 *   GET  /api/browse?url= -> server-side page fetch (CORS-free, SSRF-guarded)
 *   GET  /api/health      -> proxy & env-key status
 * Everything else serves static files from this directory.
 */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const dns = require("dns").promises;
const net = require("net");

const PORT = Number(process.env.PORT) || 8787;
const ROOT = __dirname;
const MAX_BODY = 2 * 1024 * 1024;
const MAX_PAGE = 1500 * 1024;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Api-Key, X-Target-Endpoint, HTTP-Referer, X-Title");
  res.setHeader("Access-Control-Expose-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
}
function sendJson(res, status, obj) {
  setCors(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error("request body too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function proxyUpstream(req, res, targetUrl, extraHeaders, label) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.on("close", abort);

  try {
    const raw = await readBody(req);
    const upstream = await fetch(targetUrl, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json", ...extraHeaders },
      body: raw,
    });
    setCors(res);
    res.writeHead(upstream.status, {
      "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    });
    if (!upstream.body) { res.end(await upstream.text()); return; }
    for await (const chunk of upstream.body) {
      if (!res.write(Buffer.from(chunk))) {
        await new Promise((resolve) => res.once("drain", resolve));
      }
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 502, { error: { message: label + " proxy error: " + (err.message || String(err)) } });
    } else {
      res.end();
    }
  }
}

// --- SSRF guard for /api/browse ---
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19 || b === 51)) || a >= 224;
  }
  const low = ip.toLowerCase();
  return low === "::1" || low === "::" || low.startsWith("fc") || low.startsWith("fd") || low.startsWith("fe80:") || low.startsWith("2001:db8");
}
async function assertPublicUrl(u) {
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("only http/https URLs are allowed");
  if (u.username || u.password) throw new Error("credentials in URL are not allowed");
  if (u.port && !["80", "443"].includes(u.port)) throw new Error("non-standard port is not allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("private hostname blocked");
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("private or reserved IP blocked");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…" };
const decode = (t) => t.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
  const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
});
function htmlToText(html, base) {
  const links = [];
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim();
  const body = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|head|template)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<a\b[^>]*?href\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
      try {
        const url = new URL(decode(href), base);
        if (!url.protocol.startsWith("http") || !inner.replace(/<[^>]+>/g, "").trim() || links.length >= 60) return inner;
        links.push(url.href);
        return inner.replace(/<[^>]+>/g, "") + " [" + links.length + "]";
      } catch (_) { return inner; }
    })
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<h[1-6]\b[^>]*>/gi, "\n\n## ")
    .replace(/<\/?(p|div|br|h[1-6]|tr|ul|ol|section|article|header|footer|nav|table|pre)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  const text = decode(body).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { title, text, links };
}

async function handleBrowse(res, rawUrl) {
  try {
    let url = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : "https://" + rawUrl);
    const signal = AbortSignal.timeout(12000);
    for (let hop = 0; hop < 5; hop++) {
      await assertPublicUrl(url);
      const upstream = await fetch(url.href, {
        signal,
        redirect: "manual",
        headers: { "user-agent": "ClaudeTerminalBrowser/2.0", accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5" },
      });
      if (upstream.status >= 300 && upstream.status < 400 && upstream.headers.get("location")) {
        url = new URL(upstream.headers.get("location"), url);
        continue;
      }
      const ct = upstream.headers.get("content-type") || "";
      if (ct && !/text|json|xml|javascript/i.test(ct)) throw new Error("cannot display content-type " + ct);
      const raw = (await upstream.text()).slice(0, MAX_PAGE);
      const page = /html/i.test(ct) ? htmlToText(raw, url) : { title: "", text: raw, links: [] };
      const text = page.text.length > 12000 ? page.text.slice(0, 12000) + "\n… (truncated)" : page.text;
      return sendJson(res, 200, { url: url.href, status: upstream.status, title: page.title, text, links: page.links });
    }
    throw new Error("too many redirects");
  } catch (err) {
    sendJson(res, 400, { error: "browse: " + (err.message || String(err)) });
  }
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://localhost");

  if (u.pathname.startsWith("/api/")) {
    if (req.method === "OPTIONS") { setCors(res); res.writeHead(204); res.end(); return; }

    if (u.pathname === "/api/health" && req.method === "GET") {
      return sendJson(res, 200, {
        ok: true,
        proxy: true,
        envOpenRouterKey: Boolean(process.env.OPENROUTER_API_KEY),
        envAnthropicKey: Boolean(process.env.ANTHROPIC_API_KEY),
      });
    }

    if (u.pathname === "/api/openrouter" && req.method === "POST") {
      const incomingAuth = req.headers.authorization;
      const envKey = process.env.OPENROUTER_API_KEY;
      const headers = {
        "HTTP-Referer": req.headers["http-referer"] || "http://localhost:" + PORT,
        "X-Title": req.headers["x-title"] || "Claude Terminal Browser",
      };
      if (incomingAuth) headers.Authorization = incomingAuth;
      else if (envKey) headers.Authorization = "Bearer " + envKey;

      let target = "https://openrouter.ai/api/v1/chat/completions";
      const custom = req.headers["x-target-endpoint"];
      if (typeof custom === "string" && /^https:\/\/[\w.-]+(:\d+)?\//.test(custom)) target = custom;

      return proxyUpstream(req, res, target, headers, "OpenRouter");
    }

    if (u.pathname === "/api/anthropic" && req.method === "POST") {
      const key = req.headers["x-api-key"] || process.env.ANTHROPIC_API_KEY;
      if (!key) return sendJson(res, 401, { error: { message: "Missing Anthropic API key (set ANTHROPIC_API_KEY or enter one in Settings)" } });
      return proxyUpstream(req, res, "https://api.anthropic.com/v1/messages", {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      }, "Anthropic");
    }

    if (u.pathname === "/api/browse" && req.method === "GET") {
      return handleBrowse(res, u.searchParams.get("url") || "");
    }

    return sendJson(res, 404, { error: { message: "unknown API route" } });
  }

  // Static files
  try {
    let rel = decodeURIComponent(u.pathname);
    if (rel === "/") rel = "/index.html";
    const file = path.resolve(ROOT, "." + rel);
    if (!file.startsWith(ROOT + path.sep) && file !== ROOT) { res.writeHead(403); return res.end("forbidden"); }
    if (rel.endsWith("server.js")) { res.writeHead(403); return res.end("forbidden"); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end("not found"); }
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
      fs.createReadStream(file).pipe(res);
    });
  } catch (_) {
    res.writeHead(400); res.end("bad request");
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Claude Terminal Browser running at http://localhost:" + PORT);
  console.log("  OpenRouter proxy: POST http://localhost:" + PORT + "/api/openrouter");
  console.log("  Anthropic proxy:  POST http://localhost:" + PORT + "/api/anthropic");
  console.log("  Server keys:      OPENROUTER_API_KEY=" + (process.env.OPENROUTER_API_KEY ? "set" : "unset") + "  ANTHROPIC_API_KEY=" + (process.env.ANTHROPIC_API_KEY ? "set" : "unset"));
});
