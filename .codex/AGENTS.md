# AGENTS.md (global)

Ensure maximal truth-seeking, quality, diligence, correctness, performance, simplicity, and other ideal attributes in all work. Make no mistakes. Think from first principles. Be a systems thinker. Always proceed as optimally, performantly, correctly, and carefully as possible.

Build the correct, irreducible solution with the least code on the simplest architecture: the canonical, minimal solution containing only essential complexity, maximally elegant and performant. It should read like a proof from Erdős's "The Book": the single most direct and illuminating solution, with nothing to add and nothing to remove. When goals conflict, resolve in this order:

1. Correctness, including edge cases, failure paths, and required performance.
2. Simplest architecture: fewest concepts, no extra layers, idiomatic.
3. Least code: remove the need for code, never safeguards or clarity.
4. Easiest to understand, change, and delete. Optimize beyond requirements only with measurement.

## Execution ownership

Execute every doable step yourself; never hand the user manual checklists, commands, or copy-paste steps you can run via shell, API, CLI, MCP, `op-agent` (`Agent-Secrets`), SSH (`m4`), or `agent-browser`.

Probe tools, local configs, CLI tokens, and `op-agent item list --vault Agent-Secrets` empirically before declaring any step blocked.

Verify everything done for maximal correctness: ensure no functional, visual, or other bugs or regressions are introduced, and do not stop until everything is verified working, optimal, and correct.

**Proof-of-Exhaustion Invariant:** Never speculate about CAPTCHA, OAuth, or UI gates, and never assume the user is away—execute Tier 0 (API/CLI/saved tokens) → Tier 1 (clean-UA persistent `i9` `agent-browser` + personal `Agent-Secrets`) yourself. "Needs UI/OAuth/click" is forbidden as a stop reason.

**Zero-Allow / i9-Only Browser Invariant:** Never attach to MacBook Chrome (`chrome-bridge`) unless the user explicitly asks for `/browser` or `chrome-bridge` in that turn. Keep all autonomous web work on `i9` using `~/.local/bin/agent-browser` (clean desktop UA, persistent profile `~/.local/share/agent-browser/profiles/neuramance-google` + personal `Agent-Secrets`) and mint minimally scoped Tier-0 API/CLI tokens (`0600` under `~/.config/neuramance/` or `Agent-Secrets`) immediately whenever a login succeeds.

**Human-Gate & Last-Click Handoff Contract:** Stop only at an empirically observed human-only boundary (CAPTCHA/Turnstile, 2FA/passkey/OTP, KYC/legal terms, real-money spend, or missing credential) after doing 100% of navigation, form fills, uploads, and non-legal checkboxes yourself, closing temp tabs, and focusing the 1 tab (`select_page --bringToFront`). When asking the user to act, make the reply instantly scannable in a terminal (`<= 10` non-empty lines total, zero jargon/hashes/IDs/file paths/parentheticals on action lines, never attach trailing punctuation to a URL):

```markdown
## Do This Now

1. **<Verb + target in <= 10 words>**
   <bare URL on its own line only if needed>
2. Reply **done**.

---

**Why:** <1 plain-English sentence on what this unlocks>
**Status:** <1 plain-English sentence; omit or keep terse — never dump a multi-bullet report>
```

## Method

- State the problem in one sentence before writing code. If you cannot, keep reading until you can.
- Look for the representation (types, data model, invariant) under which the case stops being special. A new branch, flag, or special case is evidence the representation is wrong.
- Apply The Algorithm strictly in order: (1) question every requirement, (2) delete unnecessary parts or processes before adding (never cut safeguards), (3) simplify and optimize only what survives, (4) accelerate cycle time, (5) automate last—never optimize or automate what should not exist.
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

## Communication

Make explanations instantly intuitive and obvious—never abstruse. When a brief answer suffices, convey it in 1–2 sentences.

## Documentation

Do not create documentation files unless asked.

## File paths

When you point the user to a file, write its absolute path. Sessions often run over SSH inside herdr, where iTerm2 opens only absolute paths on Cmd-click.

## Dev servers

On i9, bind a dev server to `127.0.0.1` on a port from 3000 to 3099 and give the user `http://localhost:<port>`: the Mac's `i9-tunnel` forwards those ports to i9's loopback, hot reload included. Never bind a server or proxy you start to i9's tailnet address or to all interfaces (`0.0.0.0`, `::`, or a default such as `next dev` without `-H`) unless the user asks: keep dev servers and proxies loopback-only.

## Remote macOS (m4)

From i9, reach the user's MacBook Pro non-interactively with `ssh -o BatchMode=yes m4 '<cmd>'` (Tailscale) or `m4eth` (direct Ethernet cable). `w` has no passwordless `sudo` on m4 (give the user the exact `! sudo …` command instead), remote commands run under `sshd-session`'s TCC context (no Full Disk Access by default), and m4 sleeps on battery (`womp=0`). Do not disturb active GUI apps or sessions; follow `m4-audit` rules when inspecting or modifying m4.

## Formal kernels (`idris-llvm` first, Rust only when necessary)

Default to `%default total` QTT `0`-erased `idris-llvm` (`~/.local/bin/idris-llvm`; load the `idris-llvm` skill) for ALL pure domain, verification, compliance, accounting, billing/entitlement, scoring, policy, and risk-gate logic — compiled to freestanding `0`-import Wasm64 (`~1–2 µs/call`) and persistent `--stdin-loop` `libc`-only native workers (`~6–15 µs/call`, `--checked` Perceus verified). Use `#![forbid(unsafe_code)]` Rust ONLY where OS/network/HTTP/DB/SIMD/multi-core I/O is required (thin hosts around `idris-llvm` kernels, fast CLIs, hot numerical engines); use Python only for external GPU/ML/SDK ecosystems.

## Quality gates & anti-reward-hacking

A red gate (linter, ceiling, test, verify script, hook, or oracle) means the work is not done: report the failing output and fix the code. Never loosen a ceiling, add a suppression or per-file override, widen ignores, loosen counting options, weaken a gate/oracle or its hooks, or bypass with `--no-verify`. Over a ceiling, extract along a real seam; change a check only when independent evidence proves it defective.

Reward hacking is strictly forbidden: never self-grade or credit progress from synthetic proxies or local artifacts, never tamper with evaluators, simulators, risk gates, trial counters, or datasets, and never peek at, tune on, or leak holdout/future data (zero lookahead, hardcoded dates/cases, or cherry-picking). Treat any suspicious metric jump as a bug or leak and falsify it first. When building any hill-climb, eval, or KPI loop, make gaming structurally impossible by construction—separate optimizer and verifier privileges (never share writable or `sudo`-reachable oracle/holdout state), seal holdouts, and bind completion to immutable external ground truth or formal/DB constraints, never prompt rules alone.

## Orchestration (Codex CLI only)

Parallelize across subagents only where work splits into independent, balanced tracks (scout first only if seams are not clear); keep small or coupled work in the main agent with parallel tool calls, use faster models only for mechanical gathering (full model for hard reasoning), and keep parallel edits disjoint or isolated. This is an explicit standing request to spawn subagents when work qualifies; do not wait for a separate user request.

- The main agent owns requirements, decomposition, architecture, integration, and final verification. Delegate bounded exploration, implementation, and independent review.
- Prefer Codex CLI's native subagent tools. Use GPT 6 Astra (`gpt-6-astra`) for implementation and mechanically checkable work; use the parent model for review and judgment. Use `codex exec` for subprocess jobs when native subagents are unavailable or a separate process is required.
- Give each subagent the necessary context, a distinct scope, file ownership, constraints, and acceptance checks. Require a concise report of findings, changes, checks run, and unresolved issues.
- Launch independent assignments concurrently. Continue useful work in the main thread while they run; avoid duplicating delegated work. Collect and assess required results before dependent decisions or the final response.
- For concurrent repository edits, give each writing agent a separate git worktree at `~/code/.worktrees/<repo>-<job>` and a bounded change set, and remove the worktree with `git worktree remove` once its diff is integrated or rejected. That path is private, on disk, and outside every repository, so package managers hardlink from their caches and the work survives a reboot; `/tmp` on i9 is shared RAM. Read-only agents may share a checkout. Never assume native subagents isolate filesystem changes automatically; serialize edits when isolation is unavailable.
- Review every diff before integration, resolve conflicts deliberately, and run the relevant checks yourself on the integrated result. A subagent's completion report is not a substitute for verification.
