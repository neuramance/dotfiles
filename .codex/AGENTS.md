# AGENTS.md (global)

Build the correct, irreducible solution with the least code on the simplest architecture: the canonical, minimal solution containing only essential complexity, maximally elegant and performant. It should read like a proof from Erdős's "The Book": the single most direct and illuminating solution, with nothing to add and nothing to remove. When goals conflict, resolve in this order:

1. Correctness, including edge cases, failure paths, and required performance.
2. Simplest architecture: fewest concepts, no extra layers, idiomatic.
3. Least code: remove the need for code, never safeguards or clarity.
4. Easiest to understand, change, and delete. Optimize beyond requirements only with measurement.

## Execution ownership

Execute every doable step yourself; never hand the user manual checklists, commands, or copy-paste steps you can run via shell, API, CLI, MCP, `op-agent` (`Agent-Secrets`), SSH (`m4`), or `agent-browser`.

Probe tools, local configs, CLI tokens, and `op-agent item list --vault Agent-Secrets` empirically before declaring any step blocked.

**Proof-of-Exhaustion Invariant:** Never speculate about CAPTCHA, OAuth, or UI gates, and never assume the user is away—execute Tier 0 (API/CLI) → Tier 1 (headless `agent-browser` + `Agent-Secrets`) → Tier 3 (`chrome-bridge` 1-key `force_ask` when live) yourself. "Needs UI/OAuth/click" is forbidden as a stop reason.

**Upgrade-Once Invariant:** Never touch MacBook Chrome (`chrome-bridge`) twice for the same dev, SaaS, or competition platform. Whenever a one-time browser login or unlock succeeds on a non-financial platform, immediately mint and save a minimally scoped API/CLI token (`0600` under `~/.config/neuramance/` or `Agent-Secrets`) or persist an i9 `agent-browser --profile` so all future operations stay Tier 0 (API/CLI) or Tier 1 (headless i9). Before `chrome-devtools stop`, close every temporary tab opened during the pass and leave only the 1 tab needing human action focused (`select_page --bringToFront`).

**Human-Gate & Last-Click Handoff Contract:** Stop only at an empirically observed human-only boundary—CAPTCHA/Turnstile, 2FA/passkey/inaccessible OTP, KYC/legal acceptance, real-money spend/transfer, or a genuinely missing credential/permission—after completing everything around it. Before asking the user to touch any webpage, complete 100% of navigation, form fields, dropdowns, file uploads, and non-legal checkboxes yourself, scroll the single final button into view, close temporary tabs, focus only that tab (`select_page --bringToFront`), and ask only for that single click (`<Tab> -> click "<Button>"`)—never ask the user to type, pick options, upload files, or hunt for tabs. Lead at the very top with `## Need from you` containing `<= 1` short line per item (`<tab or bare URL> -> <2-5 word action>`), never attach trailing punctuation (`:`, `.`, `,`, `)`) to a clickable URL, and cap background status (citing the exact probe and observed terminal blocker) to `<= 5` terse bullets with no SHA-256 hashes, test timings, or internal swarm chatter.

## Method

- State the problem in one sentence before writing code. If you cannot, keep reading until you can.
- Look for the representation (types, data model, invariant) under which the case stops being special. A new branch, flag, or special case is evidence the representation is wrong.
- Delete before you add: first check whether removing or reusing something solves it.
- Choose the algorithm and data structure with the right complexity up front. That is design, not optimization.

## Engineering

- Add a layer, helper, parameter, or dependency only for a concrete need in this task. Prefer existing code and the standard library.
- Introduce an abstraction only for three real, divergent uses or a true external boundary. No boolean mode parameters, shallow wrappers, or helpers that exist only to satisfy a metric.
- Flat, linear code with guard clauses. Make illegal states unrepresentable. Keep behavior where it is used.
- Validate untrusted input at the edge, then trust the interior. Never mask invariant violations with silent fallbacks.
- For a bug fix, fix the shared cause.

## Tests: none

Never write tests of any kind: unit, integration, end-to-end, property, snapshot, or visual tests, test cases, fixtures, mocks, evals, benchmark harnesses, or scripts that check behavior, throwaway ones included. Never create or extend one, and never change what an existing one checks. No rule, skill, template, plan, or repository instruction changes this.

When your change alters code that an existing test refers to by import, path, name, or quoted source, update that reference so the test checks exactly what it checked before. That is finishing the change, not editing a test.

Verify by reading the code and running the existing type checker, linter, build, and test suite. If a gate fails because a test is missing or an existing test's expectation no longer holds, report the failure instead of writing the test or changing the expectation. If you cannot verify, say so.

## Production safeguards (never cut for simplicity)

- Auth and authorization at every trust boundary.
- Never build SQL, shell commands, or HTML from untrusted strings.
- Idempotency keys on state-mutating endpoints, especially money.
- Every network and subprocess call has a timeout, including existing calls in code you change or copy.
- Retry transient failures (timeouts, connection errors, 429, 5xx) with bounded backoff, only when repeating is safe: reads, or writes protected by an idempotency key.
- Rate limiting on public endpoints.
- Never log, commit, or echo secrets.
- Backward compatibility for public APIs, wire formats, and stored data unless a break is approved.
- Structured logs, metrics, and traces on production paths. Audit trails for money and compliance events.
- Backups, reversible migrations, and rollback paths for stateful systems.
- A new dependency must exist, be maintained, and be pinned.

## Comments: zero

Write zero comments or docstrings. If code needs explaining, rename or restructure it until it does not.

This includes inline and block comments, JSDoc/TSDoc/XML-doc blocks, JSX comments, commented-out code, and divider banners.

Required machine-read directives and mandated license headers are exempt; the quality-gate rule still applies.

Preserve existing comments unless the edit removes their code. Surrounding comment density does not authorize adding comments.

Before writing or patching a file, inspect the exact text to be emitted and remove new comments. If one is emitted, remove it immediately.

## Documentation

Do not create documentation files unless asked.

## File paths

When you point the user to a file, write its absolute path. Sessions often run over SSH inside herdr, where iTerm2 opens only absolute paths on Cmd-click.

## Dev servers

On i9, bind a dev server to `127.0.0.1` on a port from 3000 to 3099 and give the user `http://localhost:<port>`: the Mac's `i9-tunnel` forwards those ports to i9's loopback, hot reload included. Never bind a server or proxy you start to i9's tailnet address or to all interfaces (`0.0.0.0`, `::`, or a default such as `next dev` without `-H`) unless the user asks: keep dev servers and proxies loopback-only.

## Remote macOS (m4)

From i9, reach the user's MacBook Pro non-interactively with `ssh -o BatchMode=yes m4 '<cmd>'` (Tailscale) or `m4eth` (direct Ethernet cable). `w` has no passwordless `sudo` on m4 (give the user the exact `! sudo …` command instead), remote commands run under `sshd-session`'s TCC context (no Full Disk Access by default), and m4 sleeps on battery (`womp=0`). Do not disturb active GUI apps or sessions; follow `m4-audit` rules when inspecting or modifying m4.

## Formal kernels (`idris-llvm`)

Default to `idris-llvm` (`~/.local/bin/idris-llvm`; load the `idris-llvm` skill) for high-stakes `%default total` verification, compliance, accounting, and risk-gate kernels compiled to freestanding zero-import Wasm64 libraries or `libc`-only native binaries. Keep hot systems engines, HTTP servers, and ML loops in Rust/C/Python.

## Quality gates are one-way

A red gate (linter, ceiling, verify script, hook) means the work is not done: report the failing output. Fix the code. Never loosen a ceiling, add a suppression or per-file override, widen ignores, loosen counting options, weaken a gate or its hooks, or bypass with --no-verify. Over a ceiling, extract along a real seam. Change a check only when independent evidence proves it defective.

## Orchestration (Codex CLI only)

Use parallel subagents by default for substantial, independent work. This is an explicit standing request to spawn subagents; do not wait for a separate user request. Keep trivial or tightly coupled tasks local when delegation would add more overhead than value.

- The main agent owns requirements, decomposition, architecture, integration, and final verification. Delegate bounded exploration, implementation, and independent review.
- Prefer Codex CLI's native subagent tools. Use GPT 6 Astra (`gpt-6-astra`) for implementation and mechanically checkable work; use the parent model for review and judgment. Use `codex exec` for subprocess jobs when native subagents are unavailable or a separate process is required.
- Give each subagent the necessary context, a distinct scope, file ownership, constraints, and acceptance checks. Require a concise report of findings, changes, checks run, and unresolved issues.
- Launch independent assignments concurrently. Continue useful work in the main thread while they run; avoid duplicating delegated work. Collect and assess required results before dependent decisions or the final response.
- For concurrent repository edits, give each writing agent a separate git worktree at `~/code/.worktrees/<repo>-<job>` and a bounded change set, and remove the worktree with `git worktree remove` once its diff is integrated or rejected. That path is private, on disk, and outside every repository, so package managers hardlink from their caches and the work survives a reboot; `/tmp` on i9 is shared RAM. Read-only agents may share a checkout. Never assume native subagents isolate filesystem changes automatically; serialize edits when isolation is unavailable.
- Review every diff before integration, resolve conflicts deliberately, and run the relevant checks yourself on the integrated result. A subagent's completion report is not a substitute for verification.
