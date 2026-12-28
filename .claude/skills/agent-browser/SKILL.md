---
name: agent-browser
description: "Autonomous web/browser tasks via API/CLI, headless agent-browser on i9 (default), chrome-devtools, or last-resort chrome-bridge."
---

# Browser Automation on i9

Both `agent-browser` (Rust CLI + CDP daemon) and `chrome-devtools` (on-demand DevTools CLI) are preinstalled via `mise`
and wrapped in `~/.local/bin/` to use i9's system `/usr/bin/google-chrome`, keep temporary profiles on disk
(`~/.cache/*/tmp`, never `/tmp` RAM), keep Chrome sandboxed (no `--no-sandbox`), and disable telemetry/version checks.

## Strict Execution Order

Complete doable web steps autonomously before ending your turn; never hand the user a manual browser checklist or recommend `/browser` when you can run an API/CLI or `agent-browser` yourself.

**Proof-of-Exhaustion Invariant:** Never speculate about CAPTCHA, OAuth, or UI gates or assume the user is away—run Tier 0 → Tier 1 (headless `agent-browser` + `Agent-Secrets`) → Tier 3 (`chrome-bridge` 1-key `force_ask` when live) yourself. "Needs UI/OAuth/click" is forbidden as a stop reason; every claimed human gate must cite the exact probe executed and exact observed terminal blocker.

**Upgrade-Once & Human-Gate Invariants:** Never touch MacBook Chrome (`chrome-bridge`) twice for the same dev, SaaS, or competition platform—after a one-time non-financial login/unlock, immediately mint and save a minimally scoped API/CLI token (`0600` under `~/.config/neuramance/` or `Agent-Secrets`) or persist an i9 `agent-browser --profile` so future work stays Tier 0/1. When stopping at a genuine human-only gate, use the terminal-first `## Do This Now` contract (`<= 10` non-empty lines total: short bold numbered steps of `<= 10` words each, bare URL on its own line with no trailing punctuation, `---`, and `<= 2` plain-English sentences for `**Why:**` / `**Status:**` — never a wall of status bullets).

0. **Zero-Browser API / CLI / MCP / `agent-browser read <url>` (~100–250 ms)** — skip launching Chrome whenever a direct API, CLI (`gh`, `curl`), MCP, or `agent-browser read <url>` does the job.
1. **Headless `agent-browser` on i9 (~150–350 ms, default for all browser tasks)** — JS-rendered pages, forms, dashboards, scraping, screenshots, verification, and `Agent-Secrets` logins.
2. **Headless `chrome-devtools` on i9** — Lighthouse audits, heap snapshots, and DevTools traces only.
3. **MacBook `chrome-bridge` (last resort only, gated by `PreToolUse` `browser-guard`)** — triggers a 1-key `force_ask` confirmation either when the user explicitly requests `/browser` / `chrome-bridge` / MacBook Chrome OR after Tier-1 headless `agent-browser` ran recently (`<= 60 min`) and `~/.config/google-chrome/DevToolsActivePort` is live (cold first-try attaches and absent bridge remain `deny`). Use ONLY when headless `agent-browser` is genuinely blocked by an existing personal signed-in session not in `Agent-Secrets`, a CAPTCHA/anti-bot/passkey/KYC/consent click, or an explicit user request to watch live.

## Tier 0: Zero-Browser Fast Paths (`100–250 ms`, zero Chrome process)

Before starting any browser session, check whether a direct HTTP/CLI call solves the task in one shot:

- **Docs, articles, and static/SSR pages (`agent-browser read <url>`):** pure Rust HTTP fetch (no Chrome launched). Prefers `Accept: text/markdown`, tries `<url>.md`, walks ancestor `llms.txt`, and falls back to readable HTML extraction:
  ```sh
  agent-browser read https://docs.example.com/guide
  agent-browser read https://docs.example.com/guide --outline
  agent-browser read https://docs.example.com/guide --filter auth
  agent-browser read https://docs.example.com/guide --llms index
  ```
- **Direct APIs & CLIs:** use `gh api` / `gh pr` / `gh issue` for GitHub, `curl -fsSL --max-time 15` for JSON APIs (Reddit `.json`, HN Algolia `hn.algolia.com/api/v1/`, Wikipedia REST, PyPI/npm/crates.io JSON, SEC EDGAR, arXiv, SAM.gov), and installed OAuth CLIs/MCPs instead of scraping web UIs.
- **Local Tier-0 Token Paths (check before any browser):** `gh`, `prime` (`~/.prime/config.json`), `kaggle`, `apify`, `crunch`, `~/.config/neuramance/*.env` (e.g. `zindi.env`), `op-agent` (`Agent-Secrets`), and canonical persistent i9 headless profiles (`~/.cache/agent-browser/profiles/neuramance-google`, `~/.cache/agent-browser/profiles/whop`).
- **Repeated web workflows (HTTP-first `flow`s):** record once with `--capture flow` + `agent-browser flow save <name> --param key=<val>`, then replay with `agent-browser flow run <name> --param key=<val>` (runs over direct HTTP first, falling back to the page only if the response shape changes).

## Tier 1 (Default): Headless `agent-browser` on i9 (fast, token-lean, parallel-safe)

Run `agent-browser skills get core` (or `agent-browser --help`) if you need full syntax. Always use an isolated deterministic `--session` (never `$$`, which changes on every shell call, and never the shared default unnamed session). Use `agent-browser --session "$S" read` (no URL) to extract clean text from the active tab's rendered DOM. Core interactive loop:

```sh
S="$(agent-browser session id --scope worktree --prefix agy)"
agent-browser --session "$S" batch --bail \
  "open http://127.0.0.1:3073" \
  "snapshot -i -c"
agent-browser --session "$S" batch --bail \
  "click @e1" \
  "diff snapshot" \
  "console" \
  "errors" \
  "network requests"
agent-browser --session "$S" screenshot --annotate /path/to/out.png
agent-browser --session "$S" close
```

- Use a unique `--prefix <task>` when parallel subagents run in the same worktree, and always close your session (`agent-browser --session "$S" close`) when finished (`~/.local/bin/agent-browser` defaults `AGENT_BROWSER_IDLE_TIMEOUT_MS=600000`, `AGENT_BROWSER_MAX_OUTPUT=50000`, and `AGENT_BROWSER_CONTENT_BOUNDARIES=1`).
- Prefer `snapshot -i -c` (`@e1` refs) and `diff snapshot` for post-action deltas over full DOM dumps; use `batch --bail`
  to pipeline multiple steps in one shell call (note: `click` rejects unknown flags like `--observe`).
- When `open` announces **WebMCP** tools matching the task, invoke them directly (`agent-browser --session "$S" webmcp list <tool> --frame <id> --json` then `webmcp invoke <tool> --frame <id> '{...}'`) instead of clicking through the UI.
- For SVG/canvas UI verification, use `screenshot --annotate` (draws numbered hitbox labels) and inspect the PNG with
  `read_file`.
- Also built in: `vitals`, `a11y`, `react tree|inspect|renders`, `network har start|stop`, `diff screenshot`, and
  `record start|stop` (MP4/WebM).
- **Scoped Personal 1Password (`Agent-Secrets`) login in headless `agent-browser`:** Before concluding a login requires MacBook Chrome, check `op-agent item list --vault Agent-Secrets`. For dedicated agent/test accounts stored in the user's **personal 1Password account (`my.1password.com` only — never any work/corporate account)** under the read-only `Agent-Secrets` vault (configured via `~/.config/op/service-account.env`, mode `600`, enforced by `op-agent`), share one persistent browser profile per SSO identity under `~/.cache/agent-browser/profiles/<identity>` (e.g. `agent-browser --profile ~/.cache/agent-browser/profiles/neuramance-google ...`, rather than cold per-site profiles that multiply Google/Turnstile CAPTCHAs) and fill credentials/TOTP without exposing secrets to stdout or LLM context:
  ```sh
  agent-browser-op-fill "$S" @e1 "op://Agent-Secrets/<item>/username"
  agent-browser-op-fill "$S" @e2 "op://Agent-Secrets/<item>/password"
  agent-browser-op-fill "$S" @e3 "<item>" otp
  ```
- For long multi-step exploratory browsing or repetitive clicking/scraping, delegate to a `flash` subagent so intermediate snapshots stay out of main context and each step runs in ~1s instead of ~6s.

## Specialist: `chrome-devtools` CLI (Lighthouse, heap snapshots, trace insights)

Use only when you need Lighthouse audits, memory/heap snapshot diffing, source-mapped console stacks, or DevTools
performance trace insights:

```sh
export CHROME_DEVTOOLS_SESSION_ID="cafe-0001"
chrome-devtools start --headless --isolated --executablePath /usr/bin/google-chrome --no-performance-crux
chrome-devtools new_page http://127.0.0.1:3073
chrome-devtools lighthouse_audit <pageId>
chrome-devtools stop
```

Always run `chrome-devtools stop` when done.

## Last Resort Only: MacBook Signed-In Chrome (via `chrome-bridge`)

Never use MacBook Chrome when an API/CLI or headless `agent-browser` (including a shared persistent SSO `--profile` + `Agent-Secrets`) can complete the task. `agy`'s `PreToolUse` `browser-guard` hook (`~/.gemini/config/hooks/browser-guard.sh`) denies cold first-try attaches (and any attach when `~/.config/google-chrome/DevToolsActivePort` is absent), and prompts with a 1-key `force_ask` confirmation when the user explicitly requests `/browser` / `chrome-bridge` / MacBook Chrome OR after Tier-1 headless `agent-browser` ran within the last 60 minutes with a live bridge. Use it **only** when genuinely blocked by an existing personal signed-in session not in `Agent-Secrets`, a CAPTCHA/anti-bot/hardware passkey/Touch ID/KYC gate, or an explicit user request to watch live.

When strictly required, check that `~/.config/google-chrome/DevToolsActivePort` exists (populated by `~/.local/bin/chrome-bridge-receive` over the `127.0.0.1:9222` bridge from `chrome://inspect/#remote-debugging` on the MacBook), then attach with `chrome-devtools` CLI (fastest for deterministic/scripted steps) or `/browser` in `agy` (best for open-ended visual exploration or video recording):

```sh
export CHROME_DEVTOOLS_SESSION_ID="cafe-0001"
chrome-devtools start --autoConnect --idleTimeout 15m --redactNetworkHeaders --backgroundNewPages
chrome-devtools list_pages
chrome-devtools new_page https://example.com
chrome-devtools select_page <pageId> --bringToFront
chrome-devtools navigate_page <pageId> --type url --url https://example.com
chrome-devtools take_snapshot <pageId>
chrome-devtools take_screenshot <pageId> --filePath /path/to/out.png
chrome-devtools click <pageId> <uid> --includeSnapshot
chrome-devtools fill <pageId> <uid> "<value>" --includeSnapshot
chrome-devtools evaluate_script --pageId <pageId> '() => ({ title: document.title })'
chrome-devtools list_console_messages <pageId>
chrome-devtools list_network_requests <pageId>
chrome-devtools close_page <pageId>
chrome-devtools stop
```

- **Session ID, last-click handoff & tab hygiene:** `--sessionId` (or `CHROME_DEVTOOLS_SESSION_ID`) must contain hex digits and dashes only. Always start with `--autoConnect --idleTimeout 15m --redactNetworkHeaders --backgroundNewPages`. Before handing off to the user, complete 100% of form fields, dropdowns, file uploads, and non-legal checkboxes yourself, scroll the single final button into view, close every temporary tab you opened (`close_page`), and focus only that 1 tab (`select_page <pageId> --bringToFront`).
- **Keep one session warm across consecutive turns:** each fresh `start --autoConnect` triggers a macOS Chrome **Allow** prompt. Keep the same `CHROME_DEVTOOLS_SESSION_ID` alive across consecutive turns instead of cycling `stop`/`start`; run `chrome-devtools stop` only when the overall task finishes (disconnects cleanly without closing Chrome).
- **Chain actions in one shell call:** run multiple `chrome-devtools` commands in a single shell invocation and use `evaluate_script --pageId <pageId>` to batch DOM reads/writes instead of burning an LLM turn per click.
- **Focusing new tabs:** do not pass `--background=false` to `new_page` when the daemon was started with `--backgroundNewPages`; call `select_page <pageId> --bringToFront` instead.
- **`/browser` subagent:** reuse an existing `/browser` subagent via `send_message` for follow-ups (avoids re-attaching and re-prompting **Allow**), and use `Model: "flash"` for mechanical multi-step browsing.

## Rules & Boundaries

- **Never** run `agent-browser install` or download a browser; `~/.agent-browser/config.json` pins
  `/usr/bin/google-chrome`.
- **Never** pass `--no-sandbox` or bind any browser/stream port to `0.0.0.0` or the tailnet.
- **Never** sign into a user's personal accounts in headless Chrome on i9 (use the project's test account or a dedicated
  agent-scoped account from the user's personal 1Password `Agent-Secrets` vault via `agent-browser-op-fill`; never access
  any work/corporate 1Password account). Use the MacBook `chrome-bridge` workflow above (or `/browser` in `agy`) when
  personal signed-in sessions, CAPTCHAs, or passkeys are needed.
- **Never** run `agent-browser --auto-connect` against a live user Chrome instance (known upstream bug `#2947`).
