/**
 * DockerView.js — Sandboxed iframe / Docker preview card
 *
 * Implements the preview chrome:
 *   • Window dots on left
 *   • Desktop viewport toggle (100% width)
 *   • Mobile viewport toggle (390px centered frame)
 *   • Refresh button (re-mounts srcdoc or src cleanly)
 *   • Open-in-new-tab button (Blob URL for srcdoc, direct URL for remote Docker preview)
 *
 * Zero dependencies. Safe sandbox attributes by default.
 */

const DOCKER_VIEW_STYLES_ID = "dv-component-styles";

function ensureDockerViewStyles() {
  if (typeof document === "undefined" || document.getElementById(DOCKER_VIEW_STYLES_ID)) return;
  const style = document.createElement("style");
  style.id = DOCKER_VIEW_STYLES_ID;
  style.textContent = `
    .dv-card {
      border: 1px solid #d9d6cc;
      border-radius: 14px;
      overflow: hidden;
      background: #ffffff;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    }
    .dv-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 14px;
      background: #faf9f5;
      border-bottom: 1px solid #e5e2d9;
    }
    .dv-dots {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .dv-dots span {
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: #c7c4ba;
    }
    .dv-title {
      font-size: 12px;
      color: #5c5952;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .dv-actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .dv-btn {
      appearance: none;
      border: 1px solid transparent;
      background: transparent;
      color: #4f4d46;
      border-radius: 8px;
      width: 32px;
      height: 32px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }
    .dv-btn:hover { background: #eceae2; color: #1f1e1b; }
    .dv-btn.is-active {
      background: #eae7de;
      border-color: #d0ccc0;
      color: #1f1e1b;
    }
    .dv-stage {
      background: #f5f3ec;
      padding: 16px;
      display: flex;
      justify-content: center;
      align-items: stretch;
      min-height: 360px;
    }
    .dv-frame-wrap {
      width: 100%;
      transition: max-width 0.22s ease;
      background: #ffffff;
      border: 1px solid #e3e0d7;
      border-radius: 10px;
      overflow: hidden;
      display: flex;
    }
    .dv-frame-wrap.is-mobile {
      max-width: 390px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.06);
    }
    .dv-iframe {
      width: 100%;
      min-height: 360px;
      border: 0;
      background: #ffffff;
      display: block;
    }
    .dv-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 14px;
      font-size: 11.5px;
      color: #6b675e;
      background: #faf9f5;
      border-top: 1px solid #e5e2d9;
    }
  `;
  document.head.appendChild(style);
}

const ICONS = {
  desktop: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>`,
  mobile: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M12 18h.01"/></svg>`,
  refresh: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>`,
  external: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`,
};

/**
 * Create a mounted DockerView element.
 *
 * @param {object} options
 * @param {string} [options.title="Preview"]
 * @param {string} [options.html=""]           Self-contained HTML for sandboxed srcdoc mode
 * @param {string} [options.url=""]            External Docker / preview server URL
 * @param {"desktop"|"mobile"} [options.viewport="desktop"]
 * @param {number} [options.height=420]
 * @param {string} [options.sandbox="allow-scripts allow-forms"]
 */
export function createDockerView({
  title = "Preview",
  html = "",
  url = "",
  viewport = "desktop",
  height = 420,
  sandbox = "allow-scripts allow-forms",
} = {}) {
  ensureDockerViewStyles();

  let currentHtml = html;
  let currentUrl = url;
  let currentViewport = viewport;
  let activeBlobUrl = null;

  const root = document.createElement("section");
  root.className = "dv-card";

  const toolbar = document.createElement("header");
  toolbar.className = "dv-toolbar";

  const left = document.createElement("div");
  left.style.cssText = "display:flex;align-items:center;gap:10px;min-width:0;";
  left.innerHTML = `<span class="dv-dots" aria-hidden="true"><span></span><span></span><span></span></span>`;
  const titleEl = document.createElement("span");
  titleEl.className = "dv-title";
  titleEl.textContent = title;
  left.appendChild(titleEl);

  const actions = document.createElement("div");
  actions.className = "dv-actions";

  const btnDesktop = makeButton("Desktop view", ICONS.desktop);
  const btnMobile = makeButton("Mobile view", ICONS.mobile);
  const btnRefresh = makeButton("Reload preview", ICONS.refresh);
  const btnExternal = makeButton("Open in new tab", ICONS.external);

  actions.append(btnDesktop, btnMobile, btnRefresh, btnExternal);
  toolbar.append(left, actions);

  const stage = document.createElement("div");
  stage.className = "dv-stage";

  const frameWrap = document.createElement("div");
  frameWrap.className = "dv-frame-wrap";

  const iframe = document.createElement("iframe");
  iframe.className = "dv-iframe";
  iframe.style.minHeight = `${height}px`;
  iframe.setAttribute("sandbox", sandbox);
  iframe.setAttribute("title", title);

  frameWrap.appendChild(iframe);
  stage.appendChild(frameWrap);

  const footer = document.createElement("footer");
  footer.className = "dv-footer";
  const modeBadge = document.createElement("span");
  const sizeBadge = document.createElement("span");
  footer.append(modeBadge, sizeBadge);

  root.append(toolbar, stage, footer);

  function revokeBlob() {
    if (activeBlobUrl) {
      URL.revokeObjectURL(activeBlobUrl);
      activeBlobUrl = null;
    }
  }

  function applyViewport(next) {
    currentViewport = next === "mobile" ? "mobile" : "desktop";
    frameWrap.classList.toggle("is-mobile", currentViewport === "mobile");
    btnDesktop.classList.toggle("is-active", currentViewport === "desktop");
    btnMobile.classList.toggle("is-active", currentViewport === "mobile");
    sizeBadge.textContent = currentViewport === "mobile" ? "390px" : "100%";
  }

  function mountFrame() {
    if (currentUrl) {
      iframe.removeAttribute("srcdoc");
      iframe.src = currentUrl;
      modeBadge.textContent = `Remote preview · ${currentUrl}`;
    } else {
      iframe.removeAttribute("src");
      iframe.srcdoc = currentHtml || "<p style='font-family:sans-serif;padding:16px'>No preview loaded.</p>";
      modeBadge.textContent = "Sandboxed iframe (srcdoc)";
    }
  }

  btnDesktop.addEventListener("click", () => applyViewport("desktop"));
  btnMobile.addEventListener("click", () => applyViewport("mobile"));
  btnRefresh.addEventListener("click", () => {
    iframe.srcdoc = "";
    iframe.removeAttribute("src");
    requestAnimationFrame(mountFrame);
  });
  btnExternal.addEventListener("click", () => {
    if (currentUrl) {
      window.open(currentUrl, "_blank", "noopener,noreferrer");
      return;
    }
    revokeBlob();
    activeBlobUrl = URL.createObjectURL(new Blob([currentHtml], { type: "text/html;charset=utf-8" }));
    window.open(activeBlobUrl, "_blank", "noopener,noreferrer");
  });

  applyViewport(currentViewport);
  mountFrame();

  return {
    el: root,
    setHtml(nextHtml, nextTitle) {
      currentUrl = "";
      currentHtml = String(nextHtml ?? "");
      if (nextTitle) titleEl.textContent = nextTitle;
      mountFrame();
    },
    setUrl(nextUrl, nextTitle) {
      currentUrl = String(nextUrl ?? "");
      if (nextTitle) titleEl.textContent = nextTitle;
      mountFrame();
    },
    setViewport: applyViewport,
    refresh: mountFrame,
    destroy: revokeBlob,
  };
}

function makeButton(label, svgMarkup) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "dv-btn";
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.innerHTML = svgMarkup;
  return btn;
}
