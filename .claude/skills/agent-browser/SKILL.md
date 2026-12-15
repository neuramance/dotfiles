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
# Use a named session per task/worktree so parallel agents never collide
S="check-$$"
agent-browser --session "$S" open http://127.0.0.1:3073
agent-browser --session "$S" snapshot -i -c
agent-browser --session "$S" click @e1 --observe
agent-browser --session "$S" console
agent-browser --session "$S" errors
agent-browser --session "$S" network requests
agent-browser --session "$S" screenshot --annotate /path/to/out.png
agent-browser --session "$S" close
```

- Always close your session (`agent-browser --session "$S" close`) when finished.
- Prefer `snapshot -i -c` (`@e1` refs) and `--observe` post-action deltas over full DOM dumps; use `batch` to pipeline
  multiple steps in one shell call.
- For SVG/canvas UI verification, use `screenshot --annotate` (draws numbered hitbox labels) and inspect the PNG with
  `read_file`.
- Also built in: `vitals`, `a11y`, `react tree|inspect|renders`, `network har start|stop`, `diff screenshot`, and
  `record start|stop` (MP4/WebM).
- For long multi-step exploratory browsing, delegate to a subagent so intermediate snapshots stay out of the main
  context.

## Specialist: `chrome-devtools` CLI (Lighthouse, heap snapshots, trace insights)

Use only when you need Lighthouse audits, memory/heap snapshot diffing, source-mapped console stacks, or DevTools
performance trace insights:

```sh
chrome-devtools start --headless --isolated --executablePath /usr/bin/google-chrome --no-performance-crux
chrome-devtools new_page http://127.0.0.1:3073
chrome-devtools lighthouse_audit 0
chrome-devtools stop
```

Always run `chrome-devtools stop` when done.

## MacBook Signed-In Chrome (via `chrome-bridge`)

When a task requires the user's personal signed-in Chrome on their MacBook (e.g., Google Cloud Console, SSO logins, or live visual watching), check that `~/.config/google-chrome/DevToolsActivePort` exists (populated by `~/.local/bin/chrome-bridge-receive` over the `127.0.0.1:9222` bridge from `chrome://inspect/#remote-debugging` on the MacBook), then attach with `chrome-devtools` CLI (or `/browser` in `agy`):

```sh
S="cafe-0001" # hex digits and dashes only
chrome-devtools start --autoConnect --sessionId "$S" --idleTimeout 15m --redactNetworkHeaders --backgroundNewPages
chrome-devtools --sessionId "$S" list_pages
chrome-devtools --sessionId "$S" take_snapshot <pageId>
chrome-devtools --sessionId "$S" click <pageId> <uid>
chrome-devtools --sessionId "$S" fill <pageId> <uid> "<value>"
chrome-devtools --sessionId "$S" stop
```

- Always pass `--sessionId <hex-id>` (hex digits and dashes only), `--idleTimeout 15m`, `--redactNetworkHeaders`, and `--backgroundNewPages`, and run `chrome-devtools --sessionId "$S" stop` when finished (this disconnects cleanly without closing the user's browser).
- On first attach, Chrome on the MacBook prompts the user to click **Allow** for remote debugging.

## Rules & Boundaries

- **Never** run `agent-browser install` or download a browser; `~/.agent-browser/config.json` pins
  `/usr/bin/google-chrome`.
- **Never** pass `--no-sandbox` or bind any browser/stream port to `0.0.0.0` or the tailnet.
- **Never** sign into a user's personal accounts in headless Chrome on i9 (use the project's test account only). Use the
  MacBook `chrome-bridge` workflow above (or `/browser` in `agy`) when personal signed-in sessions are needed.
- **Never** run `agent-browser --auto-connect` against a live user Chrome instance (known upstream bug `#2947`).
