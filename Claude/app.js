/* Claude Terminal Browser — UI, OpenRouter / Anthropic streaming client, settings & terminal loop. */
(function () {
  "use strict";

  const { HOME, VFS, COMMANDS, runLine, runJs, complete, resolvePath, baseName, ShellError } = window.TermShell;
  const OR_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
  const AN_ENDPOINT = "https://api.anthropic.com/v1/messages";
  const DEFAULT_MODEL = "anthropic/claude-sonnet-5.6";
  const DEFAULT_SYSTEM =
    "You are Claude, made by Anthropic, answering inside a browser-based terminal app. " +
    "Reply in plain text suited to a monospace terminal: concise, clear, no markdown tables or headings unless asked. " +
    "You cannot run commands or edit files yourself. The user can pipe files to you with 'cat file | ask ...' and save replies with: ask \"...\" > file.";

  const OR_MODELS = [
    ["anthropic/claude-sonnet-5.6", "Balanced Claude flagship · 1M context"],
    ["anthropic/claude-haiku-4.5", "Fastest · low latency & cost"],
    ["anthropic/claude-haiku-5.5", "Latest Haiku generation"],
    ["anthropic/claude-opus-5.6", "Deepest reasoning · Opus tier"],
    ["anthropic/claude-sonnet-4.6", "Previous Sonnet 4.6"],
    ["anthropic/claude-sonnet-4.5", "Widely deployed Sonnet 4.5"],
  ];
  const AN_MODELS = ["claude-sonnet-4-5", "claude-haiku-4-5", "claude-opus-4-6"];

  const $ = (id) => document.getElementById(id);
  const els = {
    stage: $("stage"), termPanel: $("termPanel"), termBody: $("termBody"), output: $("output"), log: $("log"),
    streamStatus: $("streamStatus"), streamStatusText: $("streamStatusText"), closedOverlay: $("closedOverlay"),
    promptForm: $("promptForm"), cmdInput: $("cmdInput"), promptLabel: $("promptLabel"), runBtn: $("runBtn"), stopBtn: $("stopBtn"),
    connBadge: $("connBadge"), statusDot: $("statusDot"), connLabel: $("connLabel"), activeModelLabel: $("activeModelLabel"),
    modelBtn: $("modelBtn"), modelMenu: $("modelMenu"), helpBtn: $("helpBtn"), crtBtn: $("crtBtn"), settingsBtn: $("settingsBtn"),
    sideToggleBtn: $("sideToggleBtn"), winClose: $("winClose"), winMin: $("winMin"), winMax: $("winMax"),
    termTitle: $("termTitle"), clock: $("clock"), bootUplink: $("bootUplink"), bootModel: $("bootModel"),
    fileTree: $("fileTree"), newFileBtn: $("newFileBtn"), newDirBtn: $("newDirBtn"), newItemBar: $("newItemBar"), newItemName: $("newItemName"),
    sTransport: $("sTransport"), sModel: $("sModel"), sAuth: $("sAuth"), sLatency: $("sLatency"), sChars: $("sChars"), sTurns: $("sTurns"), sEndpoint: $("sEndpoint"),
    testBtn: $("testBtn"), forgetBtn: $("forgetBtn"), exportBtn: $("exportBtn"), cmdSearch: $("cmdSearch"), cmdList: $("cmdList"),
    footStatus: $("footStatus"), footCwd: $("footCwd"), footSession: $("footSession"),
    settingsModal: $("settingsModal"), settingsForm: $("settingsForm"), closeSettings: $("closeSettings"), cancelSettings: $("cancelSettings"),
    setKey: $("setKey"), toggleKeyBtn: $("toggleKeyBtn"), rememberKey: $("rememberKey"), keyHint: $("keyHint"),
    setEndpoint: $("setEndpoint"), endpointField: $("endpointField"), setProxyUrl: $("setProxyUrl"), proxyField: $("proxyField"),
    detectProxyBtn: $("detectProxyBtn"), proxyHint: $("proxyHint"), setModel: $("setModel"), modelPresets: $("modelPresets"), modelDatalist: $("modelDatalist"),
    setMaxTokens: $("setMaxTokens"), setTemp: $("setTemp"), setSystem: $("setSystem"), settingsStatus: $("settingsStatus"),
    toast: $("toast"), reconnectBtn: $("reconnectBtn"),
  };

  // --- Session & storage helpers ---
  function sessionId() {
    const make = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
    try {
      let id = localStorage.getItem("ctb-session-id");
      if (!id) { id = make(); localStorage.setItem("ctb-session-id", id); }
      return id;
    } catch (_) { return (sessionId._f ||= make()); }
  }
  const SID = sessionId();
  const shortDir = (cwd) => (cwd === HOME ? "~" : cwd.startsWith(HOME + "/") ? "~" + cwd.slice(HOME.length) : cwd);

  function loadSettings() {
    const base = {
      transport: "openrouter",
      endpoint: OR_ENDPOINT,
      proxyUrl: "/api/openrouter",
      model: DEFAULT_MODEL,
      maxTokens: 4096,
      temp: 0.7,
      system: DEFAULT_SYSTEM,
      rememberKey: false,
      apiKey: "",
    };
    try {
      const saved = JSON.parse(localStorage.getItem("ctb-settings-v1") || "{}");
      Object.assign(base, saved);
      const persistKey = localStorage.getItem("ctb-key-persist");
      const tabKey = sessionStorage.getItem("ctb-key-tab");
      if (persistKey) { base.apiKey = persistKey; base.rememberKey = true; }
      else if (tabKey) base.apiKey = tabKey;
    } catch (_) {}
    return base;
  }

  let settings = loadSettings();
  let state = {
    cwd: HOME,
    busy: false,
    closed: false,
    minimized: false,
    maximized: false,
    abort: null,
    history: [],
    histCursor: null,
    draft: "",
    transcript: [],
    chat: [],
    lastRtt: null,
    chars: 0,
    turns: 0,
    detectedProxyBase: null, // "" means same-origin
    envProxyKey: false,
  };
  try {
    state.history = JSON.parse(localStorage.getItem("ctb-history") || "[]").slice(-100);
    state.chat = JSON.parse(sessionStorage.getItem("ctb-chat") || "[]");
  } catch (_) {}

  function saveSettings() {
    const pub = { ...settings, apiKey: undefined };
    try {
      localStorage.setItem("ctb-settings-v1", JSON.stringify(pub));
      if (settings.rememberKey && settings.apiKey) {
        localStorage.setItem("ctb-key-persist", settings.apiKey);
        sessionStorage.removeItem("ctb-key-tab");
      } else {
        localStorage.removeItem("ctb-key-persist");
        if (settings.apiKey) sessionStorage.setItem("ctb-key-tab", settings.apiKey);
        else sessionStorage.removeItem("ctb-key-tab");
      }
    } catch (_) {}
  }
  function saveChat() {
    try { sessionStorage.setItem("ctb-chat", JSON.stringify(state.chat.slice(-20))); } catch (_) {}
  }

  // --- Toast & status ---
  let toastTimer = null;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 3400);
  }
  function updateBadge(mode = "ok") {
    els.connBadge.classList.remove("warn", "err");
    if (mode === "err") els.connBadge.classList.add("err");
    else if (mode === "warn") els.connBadge.classList.add("warn");
    if (settings.transport === "openrouter") els.connLabel.textContent = settings.apiKey ? "DIRECT · CORS OK" : "NEED API KEY";
    else if (settings.transport === "proxy") els.connLabel.textContent = "CORS PROXY · ACTIVE";
    else els.connLabel.textContent = "ANTHROPIC · DIRECT";
    if (!settings.apiKey && settings.transport !== "proxy") els.connBadge.classList.add("warn");
  }

  function syncLabels() {
    els.activeModelLabel.textContent = settings.model;
    els.sModel.textContent = settings.model;
    els.sEndpoint.textContent = settings.transport === "proxy" ? settings.proxyUrl : settings.endpoint;
    els.sTransport.textContent = settings.transport === "openrouter" ? "OpenRouter Direct (CORS)" : settings.transport === "proxy" ? "CORS Proxy" : "Anthropic Messages API";
    els.sAuth.textContent = settings.apiKey ? (settings.rememberKey ? "Key saved (localStorage)" : "Key set (this tab)") : settings.transport === "proxy" ? "Server env key (if set)" : "No API key set";
    els.sLatency.textContent = state.lastRtt !== null ? state.lastRtt + " ms" : "—";
    els.sChars.textContent = state.chars.toLocaleString() + " chars";
    els.sTurns.textContent = Math.floor(state.chat.length / 2) + " turns";
    els.bootUplink.textContent = settings.transport === "openrouter" ? "OpenRouter" : settings.transport === "proxy" ? "CORS Proxy → OpenRouter" : "Anthropic API";
    els.bootModel.textContent = settings.model;
    els.footCwd.textContent = state.cwd;
    els.promptLabel.textContent = "claude@terminal:" + shortDir(state.cwd) + "$";
    els.termTitle.textContent = "claude@terminal: " + shortDir(state.cwd) + " — " + (state.closed ? "closed" : "session active");
    els.footSession.textContent = "sid:" + SID.slice(0, 6);
    updateBadge();
  }

  // --- Local proxy auto-discovery ---
  async function fetchJsonTimeout(url, ms) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms);
    try { const r = await fetch(url, { signal: c.signal }); return r.ok ? await r.json() : null; }
    catch (_) { return null; }
    finally { clearTimeout(t); }
  }
  async function detectProxy() {
    const candidates = [];
    if (location.protocol.startsWith("http")) candidates.push({ base: "", label: location.origin });
    if (location.hostname !== "localhost" && location.hostname !== "127.0.0.1") candidates.push({ base: "http://localhost:8787", label: "http://localhost:8787" });
    else if (location.port !== "8787") candidates.push({ base: "http://localhost:8787", label: "http://localhost:8787" });
    for (const c of candidates) {
      const h = await fetchJsonTimeout(c.base + "/api/health", 800);
      if (h && h.ok && h.proxy) {
        state.detectedProxyBase = c.base;
        state.envProxyKey = Boolean(h.envOpenRouterKey);
        return c.base;
      }
    }
    return null;
  }

  function getBrowseProxies() {
    const out = [];
    const fromProxy = (settings.proxyUrl || "").replace(/\/api\/openrouter\/?$/, "/api/browse");
    if (fromProxy.includes("/api/browse")) out.push(fromProxy);
    if (state.detectedProxyBase !== null) out.push(state.detectedProxyBase + "/api/browse");
    if (location.protocol.startsWith("http")) out.push(location.origin + "/api/browse");
    out.push("http://localhost:8787/api/browse");
    return [...new Set(out)];
  }

  // --- Streaming Claude client ---
  function nativeAnthropicModel(m) {
    return m.replace(/^anthropic\//, "").replace(/(\d)\.(\d)/g, "$1-$2");
  }

  async function callClaude({ question, stdin = "", signal, onToken, testMode = false }) {
    const prompt = stdin ? question + "\n\n<input>\n" + stdin.slice(0, 50000) + "\n</input>" : question;
    if (!prompt.trim()) throw new ShellError("usage: ask <question>");
    const past = testMode ? [] : state.chat.slice(-10);
    const started = performance.now();

    let url, headers = { "Content-Type": "application/json" }, body, kind;

    if (settings.transport === "proxy") {
      kind = "openai";
      url = settings.proxyUrl || (state.detectedProxyBase !== null ? state.detectedProxyBase + "/api/openrouter" : "/api/openrouter");
      if (settings.apiKey) headers.Authorization = "Bearer " + settings.apiKey;
      headers["X-Title"] = "Claude Terminal Browser";
      body = {
        model: settings.model,
        max_tokens: testMode ? 32 : settings.maxTokens,
        temperature: settings.temp,
        stream: true,
        messages: [{ role: "system", content: settings.system }, ...past, { role: "user", content: prompt }],
      };
    } else if (settings.transport === "openrouter") {
      kind = "openai";
      url = settings.endpoint || OR_ENDPOINT;
      if (!settings.apiKey) {
        throw new ShellError(
          "Claude is not connected yet — no OpenRouter API key set.\n" +
          "  1) Click the gear (top right) and paste an OpenRouter key (sk-or-v1-…), or\n" +
          "  2) Run: OPENROUTER_API_KEY=sk-or-... node server.js  and choose CORS Proxy in Settings.\n" +
          "OpenRouter supports browser CORS directly — every other shell command works now."
        );
      }
      headers.Authorization = "Bearer " + settings.apiKey;
      headers["X-Title"] = "Claude Terminal Browser";
      body = {
        model: settings.model,
        max_tokens: testMode ? 32 : settings.maxTokens,
        temperature: settings.temp,
        stream: true,
        messages: [{ role: "system", content: settings.system }, ...past, { role: "user", content: prompt }],
      };
    } else {
      kind = "anthropic";
      url = settings.endpoint && settings.endpoint.includes("anthropic") ? settings.endpoint : AN_ENDPOINT;
      if (!settings.apiKey) {
        throw new ShellError("Anthropic mode needs an API key (sk-ant-…). Open Settings (gear icon) or switch to CORS Proxy with server-side ANTHROPIC_API_KEY.");
      }
      headers["x-api-key"] = settings.apiKey;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
      body = {
        model: nativeAnthropicModel(settings.model),
        max_tokens: testMode ? 32 : settings.maxTokens,
        temperature: settings.temp,
        stream: true,
        system: settings.system,
        messages: [...past, { role: "user", content: prompt }],
      };
    }

    let res;
    try {
      res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
    } catch (err) {
      if (signal && signal.aborted) throw new ShellError("ask: aborted");
      updateBadge("err");
      throw new ShellError(
        "Network/CORS error reaching " + url + ": " + (err.message || err) + "\n" +
        "Switch to CORS Proxy in Settings and run `node server.js` for a guaranteed server-side relay."
      );
    }

    if (!res.ok || !res.body) {
      updateBadge("err");
      const text = await res.text().catch(() => "");
      let msg = text;
      try {
        const j = JSON.parse(text);
        msg = (j.error && (j.error.message || j.error)) || j.message || text;
      } catch (_) {}
      if (res.status === 401) msg = "Invalid or missing API key (" + msg + "). Open Settings to update it.";
      throw new ShellError("Claude API error " + res.status + ": " + String(msg).slice(0, 500));
    }

    let answer = "", buffer = "", dataLines = [];
    const decoder = new TextDecoder();

    const handlePayload = (payload) => {
      if (!payload || payload === "[DONE]") return;
      let j;
      try { j = JSON.parse(payload); } catch (_) { return; }
      if (j.error) throw new ShellError("Claude upstream error: " + (j.error.message || JSON.stringify(j.error)));
      let delta = "";
      if (kind === "openai") {
        const c = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
        if (typeof c === "string") delta = c;
        else if (Array.isArray(c)) delta = c.map((p) => (typeof p === "string" ? p : p.text || "")).join("");
      } else {
        if (j.type === "content_block_delta" && j.delta && j.delta.text) delta = j.delta.text;
        if (j.type === "error" && j.error) throw new ShellError("Claude stream error: " + j.error.message);
      }
      if (delta) {
        answer += delta;
        state.chars += delta.length;
        onToken(delta);
      }
    };

    const drain = (flush) => {
      const lines = buffer.split("\n");
      buffer = flush ? "" : lines.pop();
      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, "");
        if (line === "") { if (dataLines.length) { const d = dataLines.join("\n"); dataLines = []; handlePayload(d); } continue; }
        if (line.startsWith(":")) continue;
        if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
      }
      if (flush && dataLines.length) { const d = dataLines.join("\n"); dataLines = []; handlePayload(d); }
    };

    const reader = res.body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        drain(false);
      }
      buffer += decoder.decode();
      drain(true);
      if (dataLines.length) handlePayload(dataLines.join("\n"));
    } finally {
      reader.releaseLock();
    }

    state.lastRtt = Math.round(performance.now() - started);
    if (!testMode) {
      state.chat.push({ role: "user", content: prompt }, { role: "assistant", content: answer || "" });
      state.chat = state.chat.slice(-20);
      state.turns = Math.floor(state.chat.length / 2);
      saveChat();
    }
    return answer;
  }

  // --- Terminal DOM ---
  const promptHTML = () => `<span class="prompt-inline">claude@terminal:${shortDir(state.cwd)}$</span>`;
  const scrollBottom = () => { els.output.scrollTop = els.output.scrollHeight; };
  function nearBottom() { return els.output.scrollHeight - els.output.scrollTop - els.output.clientHeight < 160; }

  function addCmdEntry(line) {
    const div = document.createElement("div");
    div.className = "entry entry-cmd";
    const now = new Date();
    const ts = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
    div.innerHTML = `<span class="prompt-inline"></span> <span class="cmd-text"></span> <span class="ts">${ts}</span>`;
    div.querySelector(".prompt-inline").textContent = "claude@terminal:" + shortDir(state.cwd) + "$";
    div.querySelector(".cmd-text").textContent = line;
    els.log.appendChild(div);
    state.transcript.push("$ " + line);
    scrollBottom();
  }

  function makeBlock(kind, ai = false) {
    const pre = document.createElement("pre");
    pre.className = "out-block " + (kind === "err" ? "err" : kind === "dim" ? "dim" : ai ? "ai" : "");
    els.log.appendChild(pre);
    const rec = { kind: kind === "err" ? "err" : kind === "dim" ? "dim" : ai ? "ai" : "out", el: pre, text: "" };
    state.transcript.push(rec);
    return rec;
  }

  function pushOutput(kind, text, ai = false) {
    const last = state.transcript[state.transcript.length - 1];
    if (last && typeof last === "object" && last.el && last.kind === (kind === "err" ? "err" : kind === "dim" ? "dim" : ai ? "ai" : "out")) {
      last.text += text;
      const stick = nearBottom();
      last.el.textContent = last.text.replace(/\n$/, "");
      if (stick) scrollBottom();
      return;
    }
    const rec = makeBlock(kind, ai);
    rec.text = text;
    const stick = nearBottom();
    rec.el.textContent = text.replace(/\n$/, "");
    if (stick) scrollBottom();
  }

  function renderLinks(links) {
    if (!links || !links.length) return;
    const box = document.createElement("div");
    box.className = "link-list";
    links.slice(0, 20).forEach((u, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "link-item";
      b.textContent = "[" + (i + 1) + "] " + u;
      b.title = "Run: open " + (i + 1);
      b.addEventListener("click", () => run("open " + (i + 1)));
      box.appendChild(b);
    });
    els.log.appendChild(box);
    scrollBottom();
  }

  // --- Command execution ---
  function emitEvent(ev) {
    if (ev.type === "cwd") { state.cwd = ev.cwd; syncLabels(); }
    else if (ev.type === "links") renderLinks(ev.links);
    else if (ev.type === "ai-start") { els.streamStatus.hidden = false; els.streamStatusText.textContent = "Claude (" + settings.model + ") streaming…"; }
    else if (ev.type === "ai-end") { els.streamStatus.hidden = true; }
    else if (ev.type === "out") pushOutput("out", ev.text, ev.ai);
    else if (ev.type === "err") pushOutput("err", ev.text);
  }

  async function run(raw) {
    const line = String(raw).trim();
    addCmdEntry(raw);
    els.cmdInput.value = "";
    state.histCursor = null;
    if (!line) return;

    state.history.push(line);
    state.history = state.history.slice(-150);
    try { localStorage.setItem("ctb-history", JSON.stringify(state.history)); } catch (_) {}

    if (state.closed) { state.closed = false; els.closedOverlay.hidden = true; }
    const [name, ...args] = line.split(/\s+/);

    if (name === "clear" && line === "clear") { clearTerminal(); return; }
    if (name === "exit" && line === "exit") { closeSession(); return; }

    const controller = new AbortController();
    state.abort = controller;
    state.busy = true;
    setBusyUI(true);
    els.footStatus.textContent = "RUNNING · " + name.toUpperCase();

    try {
      if (name === "js") {
        const code = line.slice(2).trim();
        if (!code) pushOutput("err", "usage: js <code>\n");
        else await runJs(code, true, (type, text) => pushOutput(type === "err" ? "err" : "out", text), controller.signal);
      } else if (name === "node") {
        if (args.length !== 1) pushOutput("err", "usage: node <file>\n");
        else {
          const p = resolvePath(state.cwd, args[0].replace(/^["']|["']$/g, ""));
          const code = VFS.read(p, "node: " + args[0]);
          await runJs(code, false, (type, text) => pushOutput(type === "err" ? "err" : "out", text), controller.signal);
        }
      } else {
        await runLine(line, {
          cwd: state.cwd,
          emit: emitEvent,
          signal: controller.signal,
          getBrowseProxies,
          askClaude: (q, stdin, onToken, sig) => callClaude({ question: q, stdin, signal: sig, onToken }),
          getModel: () => settings.model,
          setModel: (m) => { settings.model = m; saveSettings(); syncLabels(); },
          getHistory: () => state.history,
          forgetChat: () => { state.chat = []; saveChat(); syncLabels(); },
          describeModel: () => "Claude via " + (settings.transport === "openrouter" ? "OpenRouter" : settings.transport === "proxy" ? "CORS proxy" : "Anthropic API") + " · model " + settings.model + "\nsession " + SID.slice(0, 8),
          statusReport: () =>
            "transport : " + settings.transport + "\n" +
            "endpoint  : " + (settings.transport === "proxy" ? settings.proxyUrl : settings.endpoint) + "\n" +
            "model     : " + settings.model + "\n" +
            "auth      : " + (settings.apiKey ? "API key loaded (" + (settings.rememberKey ? "localStorage" : "session") + ")" : settings.transport === "proxy" ? "using proxy/server key" : "no API key — open Settings") + "\n" +
            "cors      : OpenRouter allows Access-Control-Allow-Origin: * (direct mode); proxy mode bypasses CORS entirely\n" +
            "localproxy: " + (state.detectedProxyBase !== null ? (state.detectedProxyBase || "same-origin") + " (online)" : "not detected — run node server.js"),
        });
      }
    } catch (err) {
      if (!controller.signal.aborted) pushOutput("err", (err.message || String(err)) + "\n");
    } finally {
      emitEvent({ type: "ai-end" });
      state.busy = false;
      state.abort = null;
      setBusyUI(false);
      els.footStatus.textContent = controller.signal.aborted ? "ABORTED" : "READY";
      syncLabels();
      renderFileTree();
      if (!state.closed) els.cmdInput.focus();
    }
  }

  function setBusyUI(busy) {
    els.stopBtn.hidden = !busy;
    els.runBtn.disabled = busy;
    els.cmdInput.placeholder = busy ? "streaming / running… (Ctrl+C or STOP to abort)" : "type a command, or ask anything with: ? your question";
  }
  function clearTerminal() { els.log.innerHTML = ""; state.transcript = []; }
  function closeSession() { if (state.abort) state.abort.abort(); state.closed = true; els.closedOverlay.hidden = false; syncLabels(); }
  function reopenSession() { state.closed = false; els.closedOverlay.hidden = true; syncLabels(); els.cmdInput.focus(); }

  // --- Key handling & completion ---
  function recall(dir) {
    if (!state.history.length) return;
    if (state.histCursor === null) { state.draft = els.cmdInput.value; state.histCursor = state.history.length; }
    state.histCursor = Math.max(0, Math.min(state.history.length, state.histCursor + dir));
    els.cmdInput.value = state.histCursor === state.history.length ? state.draft : state.history[state.histCursor];
  }
  function runComplete() {
    const val = els.cmdInput.value;
    if (!val.trim()) return;
    const { word, matches } = complete(val, state.cwd);
    if (!matches.length) return;
    let common = matches[0];
    for (const m of matches) while (common && !m.startsWith(common)) common = common.slice(0, -1);
    const idx = val.lastIndexOf(word);
    if (matches.length === 1) els.cmdInput.value = val.slice(0, idx) + matches[0];
    else if (common.length > word.length) els.cmdInput.value = val.slice(0, idx) + common;
    else pushOutput("dim", matches.join("   ") + "\n");
  }

  // --- File tree & side panels ---
  const ICON_FOLDER = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M1.5 3.5h4l1.5 2h7.5v7h-13z"/></svg>';
  const ICON_FILE = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3"/></svg>';

  function renderFileTree() {
    els.fileTree.innerHTML = "";
    const list = VFS.list().filter((n) => n.path.startsWith(HOME + "/"));
    if (!list.length) { els.fileTree.innerHTML = '<div class="file-empty">Empty home folder</div>'; return; }
    for (const node of list) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "file-row" + (node.isDir ? " dir" : "");
      const rel = node.path.slice(HOME.length + 1);
      const depth = rel.split("/").length - 1;
      b.style.paddingLeft = (6 + depth * 12) + "px";
      b.innerHTML = (node.isDir ? ICON_FOLDER : ICON_FILE) + "<span></span>";
      b.querySelector("span").textContent = rel + (node.isDir ? "/" : "");
      b.title = (node.isDir ? "cd " : "cat ") + node.path;
      b.addEventListener("click", () => run(node.isDir ? "cd " + node.path : "cat " + node.path));
      els.fileTree.appendChild(b);
    }
  }

  let pendingNewDir = false;
  function openNewItem(isDir) {
    pendingNewDir = isDir;
    els.newItemBar.hidden = false;
    els.newItemName.value = "";
    els.newItemName.placeholder = isDir ? "new-folder" : "notes.txt";
    els.newItemName.focus();
  }
  els.newItemBar.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = els.newItemName.value.trim().replace(/^\/+/, "");
    if (!name) return;
    try {
      const p = resolvePath(state.cwd, name);
      VFS.write(p, "", pendingNewDir);
      els.newItemBar.hidden = true;
      renderFileTree();
      pushOutput("dim", "created " + (pendingNewDir ? "directory " : "file ") + p + "\n");
    } catch (err) { toast(err.message); }
  });

  function renderCommandList() {
    const q = els.cmdSearch.value.trim().toLowerCase();
    els.cmdList.innerHTML = "";
    COMMANDS.filter(([c, d]) => !q || c.toLowerCase().includes(q) || d.toLowerCase().includes(q)).forEach(([c, d]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cmd-item";
      const sample = c.replace(/ <.*>/, "").split(",")[0].trim();
      b.innerHTML = "<code></code><span></span>";
      b.querySelector("code").textContent = c;
      b.querySelector("span").textContent = d;
      b.addEventListener("click", () => {
        const fill = ["ask", "browse", "open", "cat", "grep", "js", "node", "cd"].includes(sample) ? c.split(",")[0].split(" ")[0] + " " : c.split(",")[0].split(" ")[0];
        els.cmdInput.value = fill;
        els.cmdInput.focus();
        if (window.innerWidth < 1180) els.stage.classList.add("side-hidden");
      });
      els.cmdList.appendChild(b);
    });
  }

  // --- Model dropdown ---
  function renderModelMenu() {
    els.modelMenu.innerHTML = "";
    for (const [id, desc] of OR_MODELS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "model-option" + (settings.model === id ? " active" : "");
      b.setAttribute("role", "menuitem");
      b.innerHTML = "<span></span><small></small>";
      b.querySelector("span").textContent = id;
      b.querySelector("small").textContent = desc;
      b.addEventListener("click", () => {
        settings.model = id;
        if (settings.transport === "anthropic") settings.transport = "openrouter";
        saveSettings();
        syncLabels();
        renderModelMenu();
        els.modelMenu.hidden = true;
        els.modelBtn.setAttribute("aria-expanded", "false");
        pushOutput("dim", "Model set to " + id + " (OpenRouter)\n");
        toast("Model: " + id);
      });
      els.modelMenu.appendChild(b);
    }
  }

  // --- Settings modal ---
  let lastFocused = null;
  function openSettings(focusModel = false) {
    lastFocused = document.activeElement;
    els.setKey.value = settings.apiKey;
    els.rememberKey.checked = settings.rememberKey;
    els.setEndpoint.value = settings.transport === "anthropic" ? AN_ENDPOINT : settings.endpoint;
    els.setProxyUrl.value = settings.proxyUrl || "/api/openrouter";
    els.setModel.value = settings.model;
    els.setMaxTokens.value = settings.maxTokens;
    els.setTemp.value = settings.temp;
    els.setSystem.value = settings.system;
    const radio = els.settingsForm.querySelector(`input[name="transport"][value="${settings.transport}"]`);
    if (radio) radio.checked = true;
    els.settingsStatus.textContent = "";
    syncTransportFields();
    els.settingsModal.hidden = false;
    setTimeout(() => (focusModel ? els.setModel : els.setKey).focus(), 30);
  }
  function closeSettings() { els.settingsModal.hidden = true; if (lastFocused) lastFocused.focus(); }

  function syncTransportFields() {
    const t = els.settingsForm.querySelector('input[name="transport"]:checked').value;
    els.endpointField.hidden = t === "proxy";
    els.proxyField.hidden = t !== "proxy";
    if (t === "anthropic") {
      els.keyHint.textContent = "(Anthropic sk-ant-…)";
      if (els.setEndpoint.value === OR_ENDPOINT || !els.setEndpoint.value) els.setEndpoint.value = AN_ENDPOINT;
      if (els.setModel.value.startsWith("anthropic/")) els.setModel.value = nativeAnthropicModel(els.setModel.value);
    } else {
      els.keyHint.textContent = "(OpenRouter sk-or-v1-…)";
      if (els.setEndpoint.value === AN_ENDPOINT) els.setEndpoint.value = OR_ENDPOINT;
      if (!els.setModel.value.startsWith("anthropic/")) els.setModel.value = DEFAULT_MODEL;
    }
    renderModelPresets(t === "anthropic" ? AN_MODELS : OR_MODELS.map((m) => m[0]));
  }
  function renderModelPresets(list) {
    els.modelPresets.innerHTML = "";
    list.forEach((m) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "preset-pill";
      b.textContent = m;
      b.addEventListener("click", () => { els.setModel.value = m; });
      els.modelPresets.appendChild(b);
    });
  }

  els.settingsForm.addEventListener("change", (e) => {
    if (e.target.name === "transport") {
      const t = e.target.value;
      if (t === "openrouter") { els.setEndpoint.value = OR_ENDPOINT; els.setModel.value = DEFAULT_MODEL; }
      if (t === "proxy" && (!els.setProxyUrl.value || els.setProxyUrl.value === "/api/openrouter")) {
        els.setProxyUrl.value = (state.detectedProxyBase !== null ? state.detectedProxyBase : "http://localhost:8787") + "/api/openrouter";
      }
      syncTransportFields();
    }
  });
  els.settingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const t = els.settingsForm.querySelector('input[name="transport"]:checked').value;
    settings.transport = t;
    settings.apiKey = els.setKey.value.trim();
    settings.rememberKey = els.rememberKey.checked;
    settings.endpoint = t === "anthropic" ? (els.setEndpoint.value.trim() || AN_ENDPOINT) : (els.setEndpoint.value.trim() || OR_ENDPOINT);
    settings.proxyUrl = els.setProxyUrl.value.trim() || "/api/openrouter";
    settings.model = els.setModel.value.trim() || DEFAULT_MODEL;
    settings.maxTokens = Math.min(64000, Math.max(16, Number(els.setMaxTokens.value) || 4096));
    settings.temp = Math.min(2, Math.max(0, Number(els.setTemp.value) || 0.7));
    settings.system = els.setSystem.value.trim() || DEFAULT_SYSTEM;
    saveSettings();
    syncLabels();
    renderModelMenu();
    closeSettings();
    pushOutput("dim", "Saved uplink: " + t + " · " + settings.model + " · " + (t === "proxy" ? settings.proxyUrl : settings.endpoint) + "\nRun `status` or click `Test live connection` to verify.\n");
    toast("Connection settings saved");
  });

  els.toggleKeyBtn.addEventListener("click", () => {
    const show = els.setKey.type === "password";
    els.setKey.type = show ? "text" : "password";
    els.toggleKeyBtn.textContent = show ? "HIDE" : "SHOW";
  });
  els.detectProxyBtn.addEventListener("click", async () => {
    els.proxyHint.textContent = "Searching for local proxy on this origin and localhost:8787…";
    const found = await detectProxy();
    if (found !== null) {
      els.setProxyUrl.value = found + "/api/openrouter";
      els.proxyHint.textContent = "Proxy found at " + (found || location.origin) + "/api/openrouter — save to connect.";
      toast("Local CORS proxy detected");
    } else {
      els.setProxyUrl.value = "http://localhost:8787/api/openrouter";
      els.proxyHint.textContent = "No proxy responded yet. Start it with: node server.js (then click AUTO again).";
    }
  });

  // --- Live connection test ---
  async function testConnection() {
    els.testBtn.disabled = true;
    els.testBtn.textContent = "Testing…";
    els.settingsStatus.textContent = "";
    const t0 = performance.now();
    try {
      const reply = await callClaude({ question: "Reply with exactly: OK", signal: new AbortController().signal, onToken: () => {}, testMode: true });
      const ms = Math.round(performance.now() - t0);
      const msg = "LIVE OK · " + settings.model + " replied \"" + reply.trim().slice(0, 60) + "\" in " + ms + " ms";
      toast(msg);
      pushOutput("dim", "[uplink test] " + msg + "\n");
      updateBadge("ok");
    } catch (err) {
      const msg = err.message || String(err);
      pushOutput("err", "[uplink test failed] " + msg + "\n");
      toast("Connection failed — see terminal for details");
      els.settingsStatus.textContent = "Failed: " + msg.split("\n")[0];
    } finally {
      syncLabels();
      els.testBtn.disabled = false;
      els.testBtn.textContent = "Test live connection";
    }
  }
  els.testBtn.addEventListener("click", testConnection);

  // --- Wire UI events ---
  els.promptForm.addEventListener("submit", (e) => { e.preventDefault(); if (!state.busy && !state.closed) run(els.cmdInput.value); });
  els.stopBtn.addEventListener("click", () => { if (state.abort) state.abort.abort(); });
  els.cmdInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp") { e.preventDefault(); recall(-1); }
    else if (e.key === "ArrowDown") { e.preventDefault(); recall(1); }
    else if (e.key === "Tab" && !e.shiftKey && els.cmdInput.value) { e.preventDefault(); runComplete(); }
    else if (e.ctrlKey && e.key.toLowerCase() === "l") { e.preventDefault(); clearTerminal(); }
    else if (e.ctrlKey && e.key.toLowerCase() === "c") {
      if (window.getSelection()?.toString()) return;
      e.preventDefault();
      if (state.busy && state.abort) state.abort.abort();
      else els.cmdInput.value = "";
      pushOutput("dim", "^C\n");
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!els.settingsModal.hidden) closeSettings();
      if (!els.modelMenu.hidden) { els.modelMenu.hidden = true; els.modelBtn.setAttribute("aria-expanded", "false"); }
      if (state.maximized) { state.maximized = false; els.stage.classList.remove("maximized"); }
    } else if (state.closed && e.key === "Enter" && els.settingsModal.hidden) {
      e.preventDefault(); reopenSession();
    } else if (e.ctrlKey && e.key.toLowerCase() === "l" && document.activeElement !== els.cmdInput && els.settingsModal.hidden) {
      e.preventDefault(); clearTerminal();
    } else if (e.ctrlKey && e.key.toLowerCase() === "c" && state.busy && document.activeElement !== els.cmdInput) {
      if (state.abort) state.abort.abort();
    }
  });
  els.output.addEventListener("click", () => { if (!window.getSelection()?.toString() && !state.closed) els.cmdInput.focus(); });

  document.querySelectorAll("[data-run]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); run(b.getAttribute("data-run")); }));
  document.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => { if (!state.busy) run(b.getAttribute("data-cmd")); }));

  els.settingsBtn.addEventListener("click", () => openSettings());
  els.connBadge.addEventListener("click", () => openSettings());
  els.closeSettings.addEventListener("click", closeSettings);
  els.cancelSettings.addEventListener("click", closeSettings);
  els.settingsModal.addEventListener("click", (e) => { if (e.target === els.settingsModal) closeSettings(); });

  els.helpBtn.addEventListener("click", () => run("help"));
  els.crtBtn.addEventListener("click", () => {
    const off = document.body.classList.toggle("crt-off");
    els.crtBtn.classList.toggle("toggle-on", !off);
    els.crtBtn.setAttribute("aria-pressed", String(!off));
  });
  els.modelBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = els.modelMenu.hidden;
    els.modelMenu.hidden = !open;
    els.modelBtn.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (e) => {
    if (!els.modelMenu.hidden && !els.modelMenu.contains(e.target) && e.target !== els.modelBtn) {
      els.modelMenu.hidden = true; els.modelBtn.setAttribute("aria-expanded", "false");
    }
  });

  els.winClose.addEventListener("click", closeSession);
  els.reconnectBtn.addEventListener("click", reopenSession);
  els.winMin.addEventListener("click", () => { state.minimized = !state.minimized; els.termPanel.classList.toggle("minimized", state.minimized); });
  els.winMax.addEventListener("click", () => { state.maximized = !state.maximized; state.minimized = false; els.termPanel.classList.remove("minimized"); els.stage.classList.toggle("maximized", state.maximized); });

  els.sideToggleBtn.addEventListener("click", () => els.stage.classList.toggle("side-hidden"));
  document.querySelectorAll(".side-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".side-tab").forEach((t) => { t.classList.toggle("active", t === tab); t.setAttribute("aria-selected", String(t === tab)); });
      ["files", "session", "cmds"].forEach((name) => { $("panel" + name[0].toUpperCase() + name.slice(1)).hidden = tab.dataset.tab !== name; });
    });
  });

  els.newFileBtn.addEventListener("click", () => openNewItem(false));
  els.newDirBtn.addEventListener("click", () => openNewItem(true));
  els.cmdSearch.addEventListener("input", renderCommandList);
  els.forgetBtn.addEventListener("click", () => { state.chat = []; saveChat(); syncLabels(); pushOutput("dim", "Claude's conversation memory cleared.\n"); toast("Conversation memory cleared"); });
  els.exportBtn.addEventListener("click", () => {
    const lines = state.transcript.map((r) => typeof r === "string" ? r : (r.kind === "ai" ? "\n[Claude]\n" : "") + r.text).join("\n");
    const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "claude-terminal-" + new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + ".txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  // Clock
  setInterval(() => {
    const d = new Date();
    els.clock.textContent = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
  }, 1000);

  // --- Init ---
  VFS.load();
  if (window.innerWidth < 1180) els.stage.classList.add("side-hidden");
  syncLabels();
  renderModelMenu();
  renderModelPresets(OR_MODELS.map((m) => m[0]));
  renderFileTree();
  renderCommandList();
  OR_MODELS.forEach(([id]) => { const o = document.createElement("option"); o.value = id; els.modelDatalist.appendChild(o); });
  setTimeout(() => els.cmdInput.focus(), 50);

  detectProxy().then((base) => {
    if (base !== null) {
      pushOutput("dim", "[proxy detected] Local CORS proxy online at " + (base || location.origin) + (state.envProxyKey ? " with server-side OPENROUTER_API_KEY" : "") + ".\n");
      if (settings.transport === "openrouter" && !settings.apiKey && state.envProxyKey) {
        settings.transport = "proxy";
        settings.proxyUrl = base + "/api/openrouter";
        syncLabels();
        pushOutput("dim", "Switched to CORS Proxy automatically — server holds OPENROUTER_API_KEY. Ready to ask.\n");
      } else if (settings.transport === "proxy" && settings.proxyUrl === "/api/openrouter") {
        settings.proxyUrl = base + "/api/openrouter";
        syncLabels();
      }
    } else {
      updateBadge(settings.apiKey || settings.transport === "proxy" ? "ok" : "warn");
    }
  });
})();
