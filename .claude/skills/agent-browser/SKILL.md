---
name: agent-browser
description: "Drive a fast, sandboxed, headless Chrome on i9 via `agent-browser` (default for web/UI/SVG/React/a11y verification, screenshots, console and network checks) or `chrome-devtools` CLI (for Lighthouse audits, heap snapshots, and DevTools trace insights). Use whenever verifying a local dev server, inspecting a rendered page, taking screenshots, checking console/network errors, or automating headless web checks in either `agy` or Claude Code."
---

# Browser Automation on i9

Both `agent-browser` (Rust CLI + CDP daemon) and `chrome-devtools` (on-demand DevTools CLI) are preinstalled via `mise`
and wrapped in `~/.local/bin/` to use i9's system `/usr/bin/google-chrome`, keep temporary profiles on disk
(`~/.cache/*/tmp`, never `/tmp` RAM), keep Chrome sandboxed (no `--no-sandbox`), and disable telemetry/version checks.

## Default: `agent-browser` (fast, token-lean, parallel-safe)

Run `agent-browser skills get core` (or `agent-browser --help`) if you need full syntax. Core loop:

```sh
S="check-$$"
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

- Always close your session (`agent-browser --session "$S" close`) when finished.
- Prefer `snapshot -i -c` (`@e1` refs) and `diff snapshot` for post-action deltas over full DOM dumps; use `batch --bail`
  to pipeline multiple steps in one shell call (note: `click` rejects unknown flags like `--observe`).
- For SVG/canvas UI verification, use `screenshot --annotate` (draws numbered hitbox labels) and inspect the PNG with
  `read_file`.
- Also built in: `vitals`, `a11y`, `react tree|inspect|renders`, `network har start|stop`, `diff screenshot`, and
  `record start|stop` (MP4/WebM).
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

## MacBook Signed-In Chrome (via `chrome-bridge`)

When a task requires the user's personal signed-in Chrome on their MacBook (e.g., Google Cloud Console, SSO logins, or live visual watching), check that `~/.config/google-chrome/DevToolsActivePort` exists (populated by `~/.local/bin/chrome-bridge-receive` over the `127.0.0.1:9222` bridge from `chrome://inspect/#remote-debugging` on the MacBook), then attach with `chrome-devtools` CLI (fastest for deterministic/scripted steps) or `/browser` in `agy` (best for open-ended visual exploration or video recording):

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

- **Session ID & cleanup:** `--sessionId` (or `CHROME_DEVTOOLS_SESSION_ID`) must contain hex digits and dashes only. Always start with `--autoConnect --idleTimeout 15m --redactNetworkHeaders --backgroundNewPages`, and run `chrome-devtools stop` when the overall task finishes (disconnects cleanly without closing Chrome).
- **Keep one session warm across turns:** each fresh `start --autoConnect` triggers a macOS Chrome **Allow** prompt. Keep the same `CHROME_DEVTOOLS_SESSION_ID` alive across follow-up turns instead of calling `start`/`stop` per turn.
- **Chain actions in one shell call:** run multiple `chrome-devtools` commands in a single shell invocation and use `evaluate_script --pageId <pageId>` to batch DOM reads/writes instead of burning an LLM turn per click.
- **Focusing new tabs:** do not pass `--background=false` to `new_page` when the daemon was started with `--backgroundNewPages`; call `select_page <pageId> --bringToFront` instead.
- **`/browser` subagent:** reuse an existing `/browser` subagent via `send_message` for follow-ups (avoids re-attaching and re-prompting **Allow**), and use `Model: "flash"` for mechanical multi-step browsing.

## Rules & Boundaries

- **Never** run `agent-browser install` or download a browser; `~/.agent-browser/config.json` pins
  `/usr/bin/google-chrome`.
- **Never** pass `--no-sandbox` or bind any browser/stream port to `0.0.0.0` or the tailnet.
- **Never** sign into a user's personal accounts in headless Chrome on i9 (use the project's test account only). Use the
  MacBook `chrome-bridge` workflow above (or `/browser` in `agy`) when personal signed-in sessions are needed.
- **Never** run `agent-browser --auto-connect` against a live user Chrome instance (known upstream bug `#2947`).
