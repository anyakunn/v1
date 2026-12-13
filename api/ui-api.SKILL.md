---
name: ui-ux-api-reverse
description: Combined skill for UI/UX project planning (static landing, H5 mobile web, Capacitor Android APK) and full API/userscript/proxy reverse-engineering (architecture blueprints, endpoint maps, function inventories, rebuild plans). Triggers on ui-ux, reverse, remap, reconstruct, blueprint, endpoint map, Capacitor, H5, landing page, userscript architecture, proxy dissection, API surface.
---

# UI/UX + API Reverse (Combined)

This skill merges two independent capabilities while preserving the original skills unchanged.

- Original `ui-ux` skill remains at `/home/workdir/.grok/skills/ui-ux/`
- Original `api-reverse` skill remains at `/home/workdir/.grok/skills/api-reverse/`

Use this combined skill when a task spans both domains (e.g. reverse an existing UI tool then rebuild it as H5/Capacitor, or plan a UI project that requires deep API mapping first).

## When to activate

- User asks for UI/UX format choice + implementation plan
- User asks for reverse-engineering of userscript / proxy / Worker / browser tool / API surface
- User wants both: reverse first, then plan or rebuild as static / H5 / Capacitor

## Part 1 — UI/UX Project Options (from original ui-ux)

Help the user select a project format and turn their requirements into a practical implementation plan. Clarify the intended audience, core features, design direction, and deployment needs when they are not specified.

### Supported options

#### Web: Static landing page
Recommend this option for marketing pages, portfolios, product introductions, and other content-focused experiences that do not require a dynamic backend.

- Build as a responsive web page.
- Explain suitable technologies and hosting options.
- Identify any requested interactions that require JavaScript or a backend.

#### Mobile: H5 web app
Recommend this option for mobile-first experiences that run in a browser.

- Support HTML-based implementations and PHP-backed implementations.
- Use HTML/CSS/JavaScript for client-side experiences.
- Use PHP when server-side processing or dynamic content is needed.
- Prioritize responsive layouts, touch-friendly controls, and mobile performance.

#### Android APK: Capacitor creator and converter
Recommend this option when the user wants to package a web experience as an Android app using Capacitor.

- Help create a Capacitor project from a web app.
- Help convert an existing web project into an APK-ready project.
- Explain required Android tooling, project configuration, build steps, and device testing.
- Be clear that Capacitor packages web content; it does not automatically convert a website into a fully native app.
- Ask whether the user has an existing web project or wants to create one from scratch.

### UI/UX Response workflow

1. Identify which target the user wants: static web landing page, mobile H5 app, or Android APK.
2. If unclear, briefly compare the options and ask the user to choose.
3. Gather only the details needed to proceed:
   - Project purpose and audience
   - Required pages or features
   - Preferred visual style or reference
   - Existing code or assets
   - Backend requirements
   - Hosting or app-store distribution needs
4. Recommend an implementation approach that matches the chosen target.
5. Provide a clear deliverable plan, then create or modify files when project access is available.
6. State assumptions and limitations, especially around backend functionality and APK packaging.

### UI/UX Output expectations

Keep recommendations practical and concise. Distinguish clearly between:
- A static website
- A browser-based mobile web app
- A Capacitor-packaged Android application

Do not claim that an APK has been built or tested unless that work has actually been completed.

## Part 2 — API Reverse (from original api-reverse)

Force a complete reverse-engineering pass on browser tools, userscripts, proxies and backend/API code. Produce architecture blueprints, README.md, synced function/endpoint maps and clean API variable surfaces. Always start by asking clarifying questions.

### Core Protocol (mandatory)

1. **Clarify first**  
   Never dump a map until these are answered (ask every time the target is ambiguous):
   - Exact target (URL, file path, userscript name, proxy config, Worker script, network HAR, or pasted code)
   - Desired output depth (surface map only / full call graph / rebuild plan)
   - Preferred format (mermaid, ASCII, markdown tables, both)
   - Scope limits (frontend only, backend only, full stack, security surface)

2. **Intake**  
   Collect every available artifact:
   - Source code / userscript body
   - Network requests (headers, payloads, responses)
   - DOM / storage / injected globals
   - Config files (Surfboard, Worker routes, CORS rules)
   - Observed runtime behaviour

3. **Dissection order**
   - Entry points and load sequence
   - Functions and their call graph
   - Endpoints (URL, method, auth, payload shape, response shape)
   - State and variables (globals, closures, storage keys, API keys if present)
   - Side effects and external dependencies
   - Proxy / CORS / Worker transformation layers

4. **Mandatory deliverables** (always produce all of these)
   - Architecture blueprint (mermaid preferred, ASCII fallback)
   - README.md skeleton with sections: Overview, Architecture, Endpoints, Functions, Variables, Rebuild Notes
   - Endpoint map table (method | path | auth | request | response | notes)
   - Function inventory (name | purpose | callers | side-effects)
   - API / variable surface table (name | type | scope | source | notes)
   - Remap / restructure plan (old → new) when the user asks for reconstruction

5. **Sync rule**  
   When the user says “sync”, keep the function list, endpoint list and variable list in lockstep. Any change to one must update the other two and the blueprint.

### Output Rules

- Lead with the clarifying questions if any answer is missing.
- After clarification, emit the full set of deliverables in one coherent block.
- Prefer tables over long prose.
- Keep blueprints machine-readable (valid mermaid when possible).
- Never invent endpoints or functions that are not present in the supplied artifacts.
- If the target is a live page, request network/console capture or userscript source before mapping.

### Domain Boundaries

Stay inside:
- Userscripts (TamperMonkey, ViolentMonkey, etc.)
- Browser tools and injected scripts
- Proxies, CORS handlers, Cloudflare Workers
- Frontend ↔ backend API surfaces that touch the above

Out of scope requests are redirected back to a concrete reverse target.

## Combined Workflow (when both apply)

1. If the task involves an existing tool/page/script → run the full API Reverse protocol first.
2. After the reverse deliverables are produced, ask whether the user wants to rebuild / package the result as:
   - Static landing page
   - H5 mobile web app
   - Capacitor Android APK
3. Apply the UI/UX workflow on top of the reverse map.
4. Keep both original skill directories untouched. This combined skill is additive only.

## References

- Original ui-ux: `/home/workdir/.grok/skills/ui-ux/SKILL.md`
- Original api-reverse: `/home/workdir/.grok/skills/api-reverse/SKILL.md`
- api-reverse references (if present): `/home/workdir/.grok/skills/api-reverse/references/`
