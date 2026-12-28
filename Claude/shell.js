/* Claude Terminal Browser — pure JS shell, virtual filesystem, pipelines & JS sandbox.
   Exposes window.TermShell (classic script, works from file:// or any static server). */
(function () {
  "use strict";

  const HOME = "/home/claude";
  const MAX_FILE = 100000;
  const MAX_NODES = 500;
  const MAX_OUTPUT = 100000;

  class ShellError extends Error {}

  const COMMANDS = [
    ["help", "Show this help"],
    ["ask <q>, ? <q>", "Ask Claude (streams from OpenRouter / Anthropic)"],
    ["forget", "Clear Claude's conversation memory"],
    ["status", "Show endpoint, model, key & proxy status"],
    ["model <id>", "Show or switch Claude model"],
    ["browse <url>", "Fetch a real webpage as text"],
    ["open <n>", "Follow link number n from last browse"],
    ["ls [-la], tree", "List files and directories"],
    ["cd, pwd", "Change or print working directory"],
    ["cat", "Display file contents"],
    ["echo", "Print text (supports > and >>)"],
    ["touch, mkdir", "Create files or folders (-p supported)"],
    ["cp, mv, rm", "Copy, move or remove (-r / -f)"],
    ["grep, wc", "Search lines (-inv) or count words"],
    ["head, tail", "Show first or last lines (-n N)"],
    ["node <file>", "Run a JS file in a sandboxed Web Worker"],
    ["js <code>", "Evaluate JavaScript in a Web Worker"],
    ["history", "Show recent commands"],
    ["date", "Current UTC time"],
    ["clear", "Clear terminal screen"],
    ["exit", "Close terminal session"],
  ];

  const SEED = [
    ["/", true, ""],
    ["/home", true, ""],
    [HOME, true, ""],
    [
      HOME + "/README.md",
      false,
      "# Claude Terminal Browser\n\n" +
        "This filesystem lives in your browser (localStorage) and survives reloads.\n\n" +
        "Try:\n" +
        "  ask Who are you and what can you do?\n" +
        "  cat README.md | ask summarize this in 3 bullets\n" +
        "  ask \"Write a haiku about terminals\" > poem.txt\n" +
        "  node scripts/hello.js\n" +
        "  browse example.com\n\n" +
        "CORS:\n" +
        "  OpenRouter allows direct browser CORS. For server-side keys or strict CORS sites,\n" +
        "  run `node server.js` and choose CORS Proxy in Settings (or leave auto-detect on).\n",
    ],
    [HOME + "/scripts", true, ""],
    [
      HOME + "/scripts/hello.js",
      false,
      "const primes = [];\nfor (let n = 2; primes.length < 10; n++) {\n  if (primes.every((p) => n % p)) primes.push(n);\n}\nconsole.log('Hello from the browser Worker sandbox!');\nconsole.log('First 10 primes:', primes.join(', '));\n",
    ],
  ];

  function resolvePath(cwd, input) {
    const full = input === "~" || input.startsWith("~/")
      ? HOME + input.slice(1)
      : input.startsWith("/")
        ? input
        : cwd + "/" + input;
    const out = [];
    for (const part of full.split("/")) {
      if (part === "..") out.pop();
      else if (part && part !== ".") out.push(part);
    }
    return "/" + out.join("/");
  }
  const parentOf = (p) => p.slice(0, p.lastIndexOf("/")) || "/";
  const baseName = (p) => p.slice(p.lastIndexOf("/") + 1) || "/";

  const VFS = {
    nodes: new Map(),

    load() {
      if (this.nodes.size) return;
      let data = null;
      try { data = JSON.parse(localStorage.getItem("claude-term-vfs-v1") || "null"); } catch (_) {}
      if (data && typeof data === "object") {
        for (const [p, n] of Object.entries(data)) {
          if (n && typeof n.isDir === "boolean") this.nodes.set(p, { isDir: n.isDir, content: n.content || "", updatedAt: new Date(n.updatedAt || Date.now()) });
        }
      }
      if (!this.nodes.has("/")) {
        for (const [path, isDir, content] of SEED) this.nodes.set(path, { isDir, content, updatedAt: new Date() });
        this.save();
      }
    },
    save() {
      try {
        const obj = {};
        for (const [p, n] of this.nodes) obj[p] = { isDir: n.isDir, content: n.content, updatedAt: n.updatedAt.toISOString() };
        localStorage.setItem("claude-term-vfs-v1", JSON.stringify(obj));
      } catch (_) {}
    },
    get(p) { this.load(); return this.nodes.get(p); },
    list() { this.load(); return [...this.nodes.entries()].map(([path, n]) => ({ path, ...n })).sort((a, b) => a.path.localeCompare(b.path)); },
    children(dir) {
      this.load();
      return [...this.nodes.keys()].filter((p) => p !== "/" && parentOf(p) === dir).sort();
    },
    descendants(dir) {
      this.load();
      const prefix = dir === "/" ? "/" : dir + "/";
      return [...this.nodes.keys()].filter((p) => p !== dir && p.startsWith(prefix)).sort();
    },
    read(p, label) {
      const node = this.get(p);
      if (!node) throw new ShellError(label + ": No such file or directory");
      if (node.isDir) throw new ShellError(label + ": Is a directory");
      return node.content;
    },
    write(p, content, isDir = false) {
      this.load();
      if (p === "/") throw new ShellError("cannot write to /");
      const parent = parentOf(p);
      const pn = this.nodes.get(parent);
      if (!pn || !pn.isDir) throw new ShellError("No such parent directory: " + parent);
      if (!isDir && content.length > MAX_FILE) throw new ShellError("file too large (max 100 KB)");
      if (!this.nodes.has(p) && this.nodes.size >= MAX_NODES) throw new ShellError("filesystem node limit reached");
      const existing = this.nodes.get(p);
      this.nodes.set(p, { isDir: Boolean(isDir), content: isDir ? "" : String(content), updatedAt: new Date() });
      if (!existing) {
        // Also persist when only creating
      }
      this.save();
    },
    remove(p) {
      for (const q of [p, ...this.descendants(p)]) this.nodes.delete(q);
      this.save();
    },
  };

  function tokenize(line) {
    const tokens = [];
    let i = 0, current = null;
    const flush = () => { if (current !== null) tokens.push({ value: current, op: false }); current = null; };
    const commandStart = () => tokens.length === 0 || (tokens[tokens.length - 1].op && !tokens[tokens.length - 1].value.startsWith(">"));

    while (i < line.length) {
      const c = line[i];
      const op = [">>", "&&", "|", ">", ";"].find((o) => line.startsWith(o, i));
      if (/\s/.test(c)) {
        flush();
        const last = tokens[tokens.length - 1];
        if (last && !last.op && (last.value === "ask" || last.value === "?") && (tokens.length === 1 || tokens[tokens.length - 2].op)) {
          const rest = line.slice(i).trim();
          if (rest && !/^["']/.test(rest)) {
            // Keep redirections working for unquoted ask? Rest is literal question unless > redirect present at end.
            tokens.push({ value: rest, op: false });
            return tokens;
          }
        }
        i++;
      } else if (op) {
        flush();
        if (commandStart()) throw new ShellError("syntax error near '" + op + "'");
        tokens.push({ value: op, op: true });
        i += op.length;
      } else if (c === '"' || c === "'") {
        const end = line.indexOf(c, i + 1);
        if (end < 0) throw new ShellError("syntax error: unterminated quote");
        current = (current ?? "") + line.slice(i + 1, end);
        i = end + 1;
      } else if (c === "\\" && i + 1 < line.length) {
        current = (current ?? "") + line[i + 1];
        i += 2;
      } else {
        current = (current ?? "") + c;
        i++;
      }
    }
    flush();
    return tokens;
  }

  const splitFlags = (args) => ({
    flags: args.filter((a) => /^-[a-zA-Z]+$/.test(a)).join("").replace(/-/g, ""),
    rest: args.filter((a) => !/^-[a-zA-Z]+$/.test(a)),
  });
  const toLines = (text) => (text ? text.replace(/\n$/, "").split("\n") : []);
  const byteLen = (s) => new Blob([s]).size;

  // --- Sandboxed JS execution in a throwaway Web Worker ---
  const WORKER_SOURCE = `
const format = (v) => {
  if (typeof v === "string") return v;
  if (v instanceof Error) return String(v);
  try { return JSON.stringify(v) ?? String(v); } catch { return String(v); }
};
let size = 0;
const send = (type, args) => {
  if (size > 50000) return;
  const text = args.map(format).join(" ") + "\\n";
  size += text.length;
  postMessage({ type, text: size > 50000 ? "… (output truncated)\\n" : text });
};
console.log = console.info = console.debug = (...a) => send("out", a);
console.error = console.warn = (...a) => send("err", a);
onmessage = async ({ data }) => {
  try {
    const result = await (0, eval)(data.code);
    if (data.printResult && result !== undefined) send("out", [result]);
  } catch (e) { send("err", [e]); }
  setTimeout(() => postMessage({ type: "done" }), 80);
};`;

  function runJs(code, printResult, onOutput, signal) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
      const worker = new Worker(url);
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.terminate();
        URL.revokeObjectURL(url);
        resolve();
      };
      const timer = setTimeout(() => { onOutput("err", "js: timed out after 5s\n"); finish(); }, 5000);
      if (signal) signal.addEventListener("abort", finish, { once: true });
      worker.onmessage = ({ data }) => (data.type === "done" ? finish() : onOutput(data.type, data.text));
      worker.onerror = (e) => { onOutput("err", e.message + "\n"); finish(); };
      worker.postMessage({ code, printResult });
    });
  }

  // --- HTML -> text + numbered links (client-side fallback) ---
  const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", copy: "©", rsquo: "’", lsquo: "‘" };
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
          if (!url.protocol.startsWith("http") || !inner.replace(/<[^>]+>/g, "").trim()) return inner;
          if (links.length >= 60) return inner;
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

  let lastLinks = [];

  async function browse(input, ctx) {
    let url;
    try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : "https://" + input); }
    catch (_) { throw new ShellError("browse: invalid URL: " + input); }

    const proxyBases = ctx.getBrowseProxies ? ctx.getBrowseProxies() : [];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const onAbort = () => controller.abort();
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      // 1) Try configured / local CORS proxy first (bypasses remote CORS + blocks private IPs server-side)
      for (const base of proxyBases) {
        try {
          const r = await fetch(base + (base.includes("?") ? "&" : "?") + "url=" + encodeURIComponent(url.href), { signal: controller.signal });
          if (r.ok) {
            const page = await r.json();
            lastLinks = page.links || [];
            const footer = lastLinks.length ? "\n\n" + lastLinks.length + " links. Type 'open <n>' to follow one." : "";
            ctx.emit({ type: "links", links: lastLinks });
            return "[" + page.status + "] " + page.url + "\n" + (page.title ? "== " + page.title + " ==\n" : "") + "\n" + page.text + footer + "\n";
          }
        } catch (err) {
          if (ctx.signal && ctx.signal.aborted) throw new ShellError("browse: aborted");
        }
      }
      // 2) Direct browser fetch (works when target sends Access-Control-Allow-Origin)
      try {
        const res = await fetch(url.href, { signal: controller.signal });
        const ct = res.headers.get("content-type") || "";
        if (ct && !/text|json|xml|javascript/i.test(ct)) throw new ShellError("cannot display content-type " + ct);
        const raw = await res.text();
        const page = /html/i.test(ct) ? htmlToText(raw, url) : { title: "", text: raw, links: [] };
        lastLinks = page.links;
        const clipped = page.text.length > 12000 ? page.text.slice(0, 12000) + "\n… (truncated)" : page.text;
        ctx.emit({ type: "links", links: lastLinks });
        const footer = lastLinks.length ? "\n\n" + lastLinks.length + " links. Type 'open <n>' to follow one." : "";
        return "[" + res.status + "] " + url.href + "\n" + (page.title ? "== " + page.title + " ==\n" : "") + "\n" + clipped + footer + "\n";
      } catch (err) {
        if (ctx.signal && ctx.signal.aborted) throw new ShellError("browse: aborted");
        throw new ShellError(
          "browse: blocked by CORS or network (" + (err.message || "fetch failed") + ").\n" +
          "Start the local proxy to browse any public URL:  node server.js\n" +
          "Then pick CORS Proxy in Settings (or reload to auto-detect)."
        );
      }
    } finally {
      clearTimeout(timeout);
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  }

  async function runCommand(ctx, name, args, stdin) {
    const { flags, rest } = splitFlags(args);
    const at = (p) => resolvePath(ctx.cwd, p);
    const need = (n, usage) => { if (rest.length < n) throw new ShellError("usage: " + usage); };
    const input = (files) => files.length ? files.map((f) => VFS.read(at(f), name + ": " + f)).join("") : stdin;

    switch (name) {
      case "help":
        return "Available commands:\n" +
          COMMANDS.map(([c, d]) => "  " + c.padEnd(20) + d).join("\n") +
          "\n\nSyntax: pipes |, redirects > >>, chains ; and &&, ? shortcut for ask\n" +
          "Keys: ↑/↓ history, Tab complete, Ctrl+C abort, Ctrl+L clear\n";
      case "whoami":
        return ctx.describeModel() + "\n";
      case "status":
        return ctx.statusReport() + "\n";
      case "model": {
        if (!rest.length) return "Current model: " + ctx.getModel() + "\nUsage: model <model-id>  (e.g. model anthropic/claude-haiku-4.5)\n";
        ctx.setModel(rest[0]);
        return "Switched model to " + rest[0] + "\n";
      }
      case "pwd": return ctx.cwd + "\n";
      case "cd": {
        const target = at(rest[0] || "~");
        const node = VFS.get(target);
        if (!node) throw new ShellError("cd: " + rest[0] + ": No such file or directory");
        if (!node.isDir) throw new ShellError("cd: " + rest[0] + ": Not a directory");
        ctx.cwd = target;
        ctx.emit({ type: "cwd", cwd: target });
        return "";
      }
      case "ls": {
        const target = at(rest[0] || ".");
        const node = VFS.get(target);
        if (!node) throw new ShellError("ls: " + (rest[0] || ".") + ": No such file or directory");
        const paths = (node.isDir ? VFS.children(target) : [target]).filter((p) => flags.includes("a") || !baseName(p).startsWith("."));
        const rows = paths.map((p) => {
          const n = VFS.get(p);
          const label = baseName(p) + (n.isDir ? "/" : "");
          if (!flags.includes("l")) return label;
          const date = n.updatedAt.toISOString().slice(5, 16).replace("T", " ");
          return (n.isDir ? "d" : "-") + " " + String(byteLen(n.content)).padStart(6) + "  " + date + "  " + label;
        });
        return rows.length ? rows.join("\n") + "\n" : "";
      }
      case "tree": {
        const root = at(rest[0] || ".");
        if (!VFS.get(root) || !VFS.get(root).isDir) throw new ShellError("tree: not a directory");
        const walk = (dir, prefix) => {
          const kids = VFS.children(dir);
          let out = [];
          kids.forEach((p, i) => {
            const last = i === kids.length - 1;
            const isDir = VFS.get(p).isDir;
            out.push(prefix + (last ? "└── " : "├── ") + baseName(p) + (isDir ? "/" : ""));
            if (isDir) out = out.concat(walk(p, prefix + (last ? "    " : "│   ")));
          });
          return out;
        };
        return [rest[0] || ".", ...walk(root, "")].join("\n") + "\n";
      }
      case "cat":
        if (!rest.length && !stdin) throw new ShellError("usage: cat <file>");
        return input(rest);
      case "echo": return args.join(" ") + "\n";
      case "touch":
        need(1, "touch <file>");
        for (const f of rest) { const p = at(f); const n = VFS.get(p); VFS.write(p, n ? n.content : "", n ? n.isDir : false); }
        return "";
      case "mkdir":
        need(1, "mkdir [-p] <dir>");
        for (const d of rest) {
          const target = at(d);
          if (flags.includes("p")) {
            let path = "";
            for (const part of target.split("/").filter(Boolean)) { path += "/" + part; if (!VFS.get(path) || !VFS.get(path).isDir) VFS.write(path, "", true); }
          } else {
            if (VFS.get(target)) throw new ShellError("mkdir: " + d + ": File exists");
            VFS.write(target, "", true);
          }
        }
        return "";
      case "rm":
        need(1, "rm [-r] <path>");
        for (const f of rest) {
          const target = at(f);
          const node = VFS.get(target);
          if (!node) { if (flags.includes("f")) continue; throw new ShellError("rm: " + f + ": No such file or directory"); }
          if (target === "/" || target === HOME || ctx.cwd === target || ctx.cwd.startsWith(target + "/")) throw new ShellError("rm: " + f + ": refusing to remove a directory you depend on");
          if (node.isDir && !/r/i.test(flags)) throw new ShellError("rm: " + f + ": Is a directory (use -r)");
          VFS.remove(target);
        }
        return "";
      case "cp":
      case "mv": {
        need(2, name + " <source> <destination>");
        const from = at(rest[0]);
        const source = VFS.get(from);
        if (!source) throw new ShellError(name + ": " + rest[0] + ": No such file or directory");
        if (name === "cp" && source.isDir && !/r/i.test(flags)) throw new ShellError("cp: use -r to copy a directory");
        let to = at(rest[1]);
        if (VFS.get(to) && VFS.get(to).isDir) to = resolvePath(to, baseName(from));
        if (to === from || to.startsWith(from + "/")) throw new ShellError(name + ": cannot copy into itself");
        for (const p of [from, ...VFS.descendants(from)]) { const n = VFS.get(p); VFS.write(to + p.slice(from.length), n.content, n.isDir); }
        if (name === "mv") VFS.remove(from);
        return "";
      }
      case "grep": {
        need(1, "grep [-inv] <text> [file]");
        const fold = (s) => (flags.includes("i") ? s.toLowerCase() : s);
        const needle = fold(rest[0]);
        return toLines(input(rest.slice(1)))
          .map((line, i) => ({ line, i, hit: fold(line).includes(needle) !== flags.includes("v") }))
          .filter((r) => r.hit)
          .map((r) => (flags.includes("n") ? r.i + 1 + ":" : "") + r.line + "\n")
          .join("");
      }
      case "wc": {
        const text = input(rest);
        const lines = toLines(text).length;
        if (flags === "l") return lines + "\n";
        return lines + " lines  " + (text.split(/\s+/).filter(Boolean).length) + " words  " + byteLen(text) + " bytes\n";
      }
      case "head":
      case "tail": {
        let n = 10;
        const files = [];
        for (let i = 0; i < args.length; i++) {
          if (args[i] === "-n") n = Math.max(0, Number(args[++i]) || 0);
          else if (/^-\d+$/.test(args[i])) n = -Number(args[i]);
          else files.push(args[i]);
        }
        const lines = toLines(input(files));
        const part = name === "head" ? lines.slice(0, n) : lines.slice(Math.max(0, lines.length - n));
        return part.map((l) => l + "\n").join("");
      }
      case "date": return new Date().toUTCString() + "\n";
      case "history":
        return ctx.getHistory().slice(-30).map((h, i) => String(i + 1).padStart(4) + "  " + h + "\n").join("");
      case "forget":
        ctx.forgetChat();
        return "Claude's conversation memory for this session was cleared.\n";
      case "browse":
        need(1, "browse <url>");
        return await browse(args[0], ctx);
      case "open": {
        need(1, "open <n>");
        const url = lastLinks[Number(args[0]) - 1];
        if (!url) throw new ShellError("open: no such link. Run 'browse <url>' first.");
        return await browse(url, ctx);
      }
      case "clear":
      case "exit":
      case "node":
      case "js":
        throw new ShellError(name + ": handled in terminal (cannot be piped)");
      default:
        throw new ShellError(name + ": command not found. Type 'help' for commands.");
    }
  }

  function report(ctx, err) {
    if (ctx.signal && ctx.signal.aborted) return;
    ctx.emit({ type: "err", text: (err instanceof ShellError ? err.message : String(err && err.message || err)) + "\n" });
  }

  async function runPipeline(ctx, tokens) {
    try {
      const stages = [{ words: [] }];
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        const stage = stages[stages.length - 1];
        if (!t.op) stage.words.push(t.value);
        else if (t.value === "|") stages.push({ words: [] });
        else {
          const file = tokens[++i];
          if (!file || file.op) throw new ShellError("syntax error: missing file after redirect");
          stage.redirect = { file: file.value, append: t.value === ">>" };
        }
      }

      let data = "";
      for (let index = 0; index < stages.length; index++) {
        const { words, redirect } = stages[index];
        const [name, ...args] = words;
        if (!name) throw new ShellError("syntax error: empty command");
        const visible = index === stages.length - 1 && !redirect;

        if (name === "ask" || name === "?") {
          const q = args.join(" ");
          if (!q && !data) throw new ShellError('usage: ask <question>  (or pipe input: cat file | ask summarize)');
          let streamed = false;
          ctx.emit({ type: "ai-start" });
          data = await ctx.askClaude(q, data, (text) => {
            if (!streamed) streamed = true;
            if (visible) ctx.emit({ type: "out", text, ai: true });
          }, ctx.signal);
          ctx.emit({ type: "ai-end" });
          if (streamed) data += "\n";
          if (visible) ctx.emit({ type: "out", text: "\n", ai: true });
        } else {
          data = await runCommand(ctx, name, args, data);
          if (data.length > MAX_OUTPUT) data = data.slice(0, MAX_OUTPUT) + "\n… (output truncated)\n";
          if (visible && data) ctx.emit({ type: "out", text: data });
        }

        if (redirect) {
          const path = resolvePath(ctx.cwd, redirect.file);
          const before = redirect.append && VFS.get(path) ? VFS.read(path, redirect.file) : "";
          VFS.write(path, before + data);
          data = "";
        }
      }
      return true;
    } catch (err) {
      ctx.emit({ type: "ai-end" });
      report(ctx, err);
      return false;
    }
  }

  async function runLine(line, options) {
    const ctx = { ...options, cwd: VFS.get(options.cwd) && VFS.get(options.cwd).isDir ? options.cwd : HOME };
    if (ctx.cwd !== options.cwd) ctx.emit({ type: "cwd", cwd: ctx.cwd });
    try {
      const tokens = tokenize(line);
      let i = 0, ok = true, join = ";";
      while (i < tokens.length) {
        let end = i;
        while (end < tokens.length && !(tokens[end].op && (tokens[end].value === ";" || tokens[end].value === "&&"))) end++;
        const pipeline = tokens.slice(i, end);
        if (join === ";" || ok) ok = await runPipeline(ctx, pipeline);
        join = tokens[end] ? tokens[end].value : ";";
        i = end + 1;
      }
    } catch (err) {
      report(ctx, err);
    }
  }

  function complete(partial, cwd) {
    const word = partial.match(/\S*$/)[0];
    const names = COMMANDS.flatMap(([c]) => c.replace(/ <.*>/, "").split(/, /)).concat(["?", "whoami"]);
    let matches;
    if (word === partial) {
      matches = [...new Set(names.filter((n) => n.startsWith(word)).map((n) => n + " "))];
    } else {
      const slash = word.lastIndexOf("/") + 1;
      const typedDir = word.slice(0, slash);
      matches = VFS.children(parentOf(probe))
        .filter((p) => baseName(p).startsWith(word.slice(slash)))
        .map((p) => typedDir + baseName(p) + (VFS.get(p).isDir ? "/" : " "));
    }
    return { word, matches };
  }

  window.TermShell = { HOME, VFS, COMMANDS, runLine, runJs, complete, resolvePath, baseName, ShellError };
})();
