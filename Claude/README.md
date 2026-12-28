# Claude // Terminal Browser (HTML · CSS · JS)

Pure `index.html` + `styles.css` + `shell.js` + `app.js` — no build step, no React, no bundler.
Connected to **real Claude models** through **OpenRouter** (default `anthropic/claude-sonnet-5.6`) or the Anthropic Messages API.

## Two ways to run

### 1. Zero-server / static hosting (works immediately)
Open `index.html` directly, or upload these files to any static host. OpenRouter sends
`Access-Control-Allow-Origin: *`, so direct browser requests (`transport: openrouter`) are CORS-safe.

1. Click the gear icon (or `Settings`) and paste an OpenRouter key (`sk-or-v1-...`).
2. Choose `OpenRouter Direct`, click **SAVE & CONNECT**.
3. Run `Test live connection` in the LINK panel, or type `ask Hello Claude`.

### 2. Local CORS proxy (bypasses CORS & hides API keys)
`server.js` is a zero-dependency Node 18+ server that serves the static files and forwards `/api/openrouter` to `https://openrouter.ai/api/v1/chat/completions` with SSE streaming, plus `/api/anthropic` and `/api/browse`:

```bash
node server.js
# optional — keeps your key on the server so browsers never see it:
OPENROUTER_API_KEY=sk-or-v1-... node server.js
```

Then open `http://localhost:8787`. The app auto-detects the proxy; if `OPENROUTER_API_KEY` is set on the server it switches to CORS Proxy automatically. Otherwise choose **CORS Proxy** in Settings. Use `AUTO` to fill in the detected proxy address.

Custom endpoints: in CORS Proxy mode, `POST /api/openrouter` also accepts an `X-Target-Endpoint` header pointing to an `https://...` OpenRouter-compatible endpoint.

## Shell features
- `ask <question>` or `? <question>` — streams Claude replies token-by-token with conversation memory (`forget` clears it).
- Pipes & redirects: `cat README.md | ask summarize this`, `ask "write a poem" > poem.txt`.
- Filesystem in `localStorage`: `ls`, `cd`, `cat`, `echo`, `mkdir`, `touch`, `cp`, `mv`, `rm`, `grep`, `wc`, `head`, `tail`, `tree`.
- `node scripts/hello.js` and `js <expr>` run in an isolated 5-second Web Worker sandbox.
- `browse example.com` and `open 1` fetch real webpages (uses `/api/browse` proxy to avoid CORS; falls back to direct CORS fetch).
- `↑/↓` history, `Tab` completion, `Ctrl+C` abort stream, `Ctrl+L` clear, clickable file tree & command palette, model quick-switcher, CRT overlay toggle, log export.

## Security note
Direct mode stores your API key in `sessionStorage` (or `localStorage` only if you tick "Remember key"). Proxy mode with a server-side environment variable keeps keys entirely off the client.
