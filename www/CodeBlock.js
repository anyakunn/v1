/**
 * CodeBlock.js — Snippet viewer card with Copy, Download, and View controls
 *
 * Features:
 *   • File icon + path header
 *   • Copy button (Clipboard API + textarea fallback + confirmation tick)
 *   • Download button (preserves filename via Blob download)
 *   • View button (opens full-code modal dialog or triggers custom onView preview callback)
 *   • Dark line-numbered code viewport
 *   • Collapsible footer ("Show all N lines" / "Collapse")
 *
 * Zero dependencies.
 */

const CODE_BLOCK_STYLES_ID = "cb-component-styles";

function ensureCodeBlockStyles() {
  if (typeof document === "undefined" || document.getElementById(CODE_BLOCK_STYLES_ID)) return;
  const style = document.createElement("style");
  style.id = CODE_BLOCK_STYLES_ID;
  style.textContent = `
    .cb-card {
      border: 1px solid #d9d6cc;
      border-radius: 14px;
      overflow: hidden;
      background: #1f221f;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    }
    .cb-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      background: #faf9f5;
      border-bottom: 1px solid #e5e2d9;
    }
    .cb-file {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12.5px;
      color: #4f4d46;
      min-width: 0;
    }
    .cb-file-name {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .cb-actions {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .cb-btn {
      appearance: none;
      border: 1px solid transparent;
      background: transparent;
      color: #55524a;
      border-radius: 8px;
      height: 30px;
      padding: 0 8px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      cursor: pointer;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .cb-btn:hover { background: #eceae2; color: #1f1e1b; }
    .cb-btn.is-ok { color: #166534; }
    .cb-body {
      position: relative;
      background: #1f221f;
      color: #d8ddd6;
      overflow-x: auto;
      padding: 14px 0;
    }
    .cb-body.is-collapsed {
      max-height: 360px;
      overflow-y: hidden;
    }
    .cb-table {
      width: 100%;
      border-collapse: collapse;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12.5px;
      line-height: 1.55;
    }
    .cb-ln {
      width: 44px;
      padding: 0 12px 0 14px;
      text-align: right;
      color: #6b726b;
      user-select: none;
      vertical-align: top;
    }
    .cb-code {
      padding: 0 18px 0 4px;
      white-space: pre;
    }
    .cb-toggle {
      width: 100%;
      appearance: none;
      border: 0;
      border-top: 1px solid #303430;
      background: #252825;
      color: #c8cec7;
      padding: 10px 14px;
      font-size: 12px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .cb-toggle:hover { background: #2d312d; color: #ffffff; }
    .cb-modal {
      width: min(92vw, 960px);
      max-height: 86vh;
      padding: 0;
      border: 1px solid #d9d6cc;
      border-radius: 14px;
      overflow: hidden;
      background: #1f221f;
    }
    .cb-modal::backdrop {
      background: rgba(17, 19, 17, 0.58);
      backdrop-filter: blur(2px);
    }
    .cb-modal-scroll {
      max-height: 74vh;
      overflow: auto;
      padding: 14px 0;
    }
  `;
  document.head.appendChild(style);
}

const ICONS = {
  file: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/></svg>`,
  copy: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  check: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  download: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
  view: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`,
  close: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
  chevronDown: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
  chevronUp: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>`,
};

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.cssText = "position:fixed;left:-9999px;opacity:0;";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
}

function downloadText(filename, content) {
  const safeName = (filename || "snippet.txt").split("/").pop();
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildLineTable(code) {
  const table = document.createElement("table");
  table.className = "cb-table";
  const tbody = document.createElement("tbody");
  const lines = String(code ?? "").split(/\r?\n/);

  lines.forEach((line, idx) => {
    const tr = document.createElement("tr");
    const ln = document.createElement("td");
    ln.className = "cb-ln";
    ln.textContent = String(idx + 1);
    const td = document.createElement("td");
    td.className = "cb-code";
    td.textContent = line || " ";
    tr.append(ln, td);
    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  return { table, lineCount: lines.length };
}

/**
 * Create a CodeBlock snippet card with Copy, Download, and View controls.
 *
 * @param {object} options
 * @param {string} [options.filename="snippet.txt"]
 * @param {string} [options.code=""]
 * @param {number} [options.collapseAfter=20]
 * @param {function} [options.onView] Optional callback (e.g. send HTML into DockerView)
 */
export function createCodeBlock({
  filename = "snippet.txt",
  code = "",
  collapseAfter = 20,
  onView = null,
} = {}) {
  ensureCodeBlockStyles();

  let currentCode = String(code ?? "");
  let currentFilename = filename;
  let expanded = false;

  const root = document.createElement("section");
  root.className = "cb-card";

  const header = document.createElement("header");
  header.className = "cb-header";

  const fileMeta = document.createElement("div");
  fileMeta.className = "cb-file";
  fileMeta.innerHTML = ICONS.file;
  const nameEl = document.createElement("span");
  nameEl.className = "cb-file-name";
  nameEl.textContent = currentFilename;
  fileMeta.appendChild(nameEl);

  const actions = document.createElement("div");
  actions.className = "cb-actions";

  const btnView = makeActionButton("View", ICONS.view, "View full snippet");
  const btnCopy = makeActionButton("Copy", ICONS.copy, "Copy snippet");
  const btnDownload = makeActionButton("Download", ICONS.download, "Download file");

  actions.append(btnView, btnCopy, btnDownload);
  header.append(fileMeta, actions);

  const body = document.createElement("div");
  body.className = "cb-body";

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "cb-toggle";

  root.append(header, body, toggleBtn);

  function renderCode() {
    body.innerHTML = "";
    const { table, lineCount } = buildLineTable(currentCode);
    body.appendChild(table);

    const needsCollapse = lineCount > collapseAfter;
    toggleBtn.hidden = !needsCollapse;
    body.classList.toggle("is-collapsed", needsCollapse && !expanded);

    toggleBtn.innerHTML = expanded
      ? `${ICONS.chevronUp}<span>Collapse</span>`
      : `${ICONS.chevronDown}<span>Show all ${lineCount} lines</span>`;
  }

  function openModalViewer() {
    const dialog = document.createElement("dialog");
    dialog.className = "cb-modal";

    const mHeader = document.createElement("div");
    mHeader.className = "cb-header";
    const mTitle = document.createElement("span");
    mTitle.className = "cb-file";
    mTitle.textContent = currentFilename;

    const mClose = makeActionButton("Close", ICONS.close, "Close viewer");
    mClose.addEventListener("click", () => {
      dialog.close();
      dialog.remove();
    });
    mHeader.append(mTitle, mClose);

    const mBody = document.createElement("div");
    mBody.className = "cb-modal-scroll";
    mBody.appendChild(buildLineTable(currentCode).table);

    dialog.append(mHeader, mBody);
    dialog.addEventListener("click", (ev) => {
      if (ev.target === dialog) {
        dialog.close();
        dialog.remove();
      }
    });
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  btnCopy.addEventListener("click", async () => {
    try {
      await copyText(currentCode);
      btnCopy.classList.add("is-ok");
      btnCopy.innerHTML = `${ICONS.check}<span>Copied</span>`;
      setTimeout(() => {
        btnCopy.classList.remove("is-ok");
        btnCopy.innerHTML = `${ICONS.copy}<span>Copy</span>`;
      }, 1600);
    } catch {
      btnCopy.innerHTML = `<span>Failed</span>`;
    }
  });

  btnDownload.addEventListener("click", () => {
    downloadText(currentFilename, currentCode);
  });

  btnView.addEventListener("click", () => {
    if (typeof onView === "function") {
      onView({ filename: currentFilename, code: currentCode });
    } else {
      openModalViewer();
    }
  });

  toggleBtn.addEventListener("click", () => {
    expanded = !expanded;
    renderCode();
  });

  renderCode();

  return {
    el: root,
    update({ filename: nextName, code: nextCode } = {}) {
      if (nextName !== undefined) {
        currentFilename = nextName;
        nameEl.textContent = currentFilename;
      }
      if (nextCode !== undefined) {
        currentCode = String(nextCode);
      }
      renderCode();
    },
  };
}

function makeActionButton(label, iconSvg, ariaLabel) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "cb-btn";
  btn.title = ariaLabel;
  btn.setAttribute("aria-label", ariaLabel);
  btn.innerHTML = `${iconSvg}<span>${label}</span>`;
  return btn;
}