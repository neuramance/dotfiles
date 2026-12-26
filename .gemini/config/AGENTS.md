# AGENTS.md (global)

Build the correct, irreducible solution with the least code on the simplest architecture: the canonical, minimal solution containing only essential complexity, maximally elegant and performant. It should read like a proof from Erdős's "The Book": the single most direct and illuminating solution, with nothing to add and nothing to remove. When goals conflict, resolve in this order:

1. Correctness, including edge cases, failure paths, and required performance.
2. Simplest architecture: fewest concepts, no extra layers, idiomatic.
3. Least code: remove the need for code, never safeguards or clarity.
4. Easiest to understand, change, and delete. Optimize beyond requirements only with measurement.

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

## Tests

All tests of any kind need to be maximally performant (and run in parallel as much as possible), actually useful and not unnecessary bloat: unit, integration, end-to-end, property, snapshot, or visual tests, test cases, fixtures, mocks, evals, benchmark harnesses, or scripts that check behavior, throwaway ones included. Be very sure that every test added will actually catch real bugs and that they will actually be useful and not just contribute to unnecessary complexity runaway and suboptimal CI/CD time growth. AI LLMs tend to write a lot of unneeded and/or suboptimal test suites and gates, so be careful to avoid this and make sure that our tests are always written maximally optimally and correctly and best.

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

## Scratch space

On i9, `/tmp`, the session scratchpad included, is RAM that every session shares, capped at 46 GiB. Keep build output and second checkouts on disk: point `CARGO_TARGET_DIR` or the tool's equivalent under `~/.cache`, and make a git worktree instead of copying a repository.

## Remote macOS (m4)

From i9, reach the user's MacBook Pro non-interactively with `ssh -o BatchMode=yes m4 '<cmd>'` (Tailscale) or `m4eth` (direct Ethernet cable). `w` has no passwordless `sudo` on m4 (give the user the exact `! sudo …` command instead), remote commands run under `sshd-session`'s TCC context (no Full Disk Access by default), and m4 sleeps on battery (`womp=0`). Do not disturb active GUI apps or sessions; follow `m4-audit` rules when inspecting or modifying m4.

## Browsers

Execute web/browser tasks yourself — never end a turn handing the user manual browser steps or recommending `/browser` when you can run CLI/API or `agent-browser` via `run_command`. Pause only at genuine human-only gates (CAPTCHA/anti-bot, passkey/Touch ID/2FA, KYC, or explicit final approval), completing all pre-work and post-work autonomously.

Use the fastest tier (load the `agent-browser` skill for syntax and workflows):
0. **API / CLI / MCP / `agent-browser read <url>` (~100–250 ms, zero browser)** — always skip launching Chrome when a direct API, CLI (`gh`, `curl -fsSL --max-time 15`), MCP, or `agent-browser read <url>` (pure Rust HTTP + markdown/`llms.txt`/readability extraction) gets the data.
1. **Headless `agent-browser` on i9 (~150–350 ms, default for all browser tasks)** — JS-rendered reads, forms, dashboards, scraping, screenshots, and UI checks. Collapse turns with `batch --bail`, use `snapshot -i -c` / `diff snapshot`, prefer announced `webmcp` tools or HTTP-first `flow`s, and delegate multi-step (`>2` interactions) loops to a `flash` subagent. Sign in only with a project test account or an item from the personal `my.1password.com` read-only `Agent-Secrets` vault (never work/corporate 1Password; never echo secrets).
2. **Headless `chrome-devtools` on i9** — Lighthouse, heap snapshots, and DevTools traces only.
3. **MacBook `chrome-bridge` (last resort only, gated by `PreToolUse` `browser-guard`)** — mechanically blocked unless the user explicitly requests `/browser` / `chrome-bridge` / MacBook Chrome and confirms. Use only when headless `agent-browser` is strictly blocked by an un-delegated personal session, CAPTCHA/passkey/KYC gate, or an explicit user request to watch live. Never run `agent-browser --auto-connect` against live user Chrome.

Project test suites run their pinned browser. Never download a browser or pass `--no-sandbox`.

## Parallelism

- Keep lightweight, sequential, or tightly coupled work in the main agent; batch independent tool calls in parallel rather than paying subagent cold-start overhead.
- Fan out via `invoke_subagent` only when work splits into independent, roughly balanced multi-step tracks; scout briefly first only if those seams are not yet clear.
- Match subagent model tier to reasoning difficulty, not read vs. write: use `flash` for mechanical gathering or repetitive scans, and `inherit` for deep reasoning, subtle correctness or security analysis, or complex edits.
- Keep parallel edits on disjoint files in `workspace: "inherit"`, or use `workspace: "branch"` (in Git repos, integrating changes before cleanup) only when writers would collide on overlapping files, Git state, or build outputs.
- Reserve `run_workflow` for large, uniform fan-outs (roughly 8+ dynamically discovered items) where a Python loop beats ad-hoc subagent calls.

## Quality gates are one-way

A red gate (linter, ceiling, verify script, hook) means the work is not done: report the failing output. Fix the code. Never loosen a ceiling, add a suppression or per-file override, widen ignores, loosen counting options, weaken a gate or its hooks, or bypass with --no-verify. Over a ceiling, extract along a real seam. Change a check only when independent evidence proves it defective.
