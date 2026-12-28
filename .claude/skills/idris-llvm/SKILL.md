---
name: idris-llvm
description: Compile %default total Idris 2 dependent-type verification, compliance, accounting, and risk-gate kernels via LLVM 24 to freestanding zero-import Wasm64 libraries and libc-only native x86-64 binaries using ~/.local/bin/idris-llvm.
---

# `idris-llvm` Formal Verification Kernels

## Default Boundary (Idris-First, Rust-Only-When-Necessary)

- **Default YES (`idris-llvm` FIRST for all pure logic):** Every pure decision, verification, accounting, billing/entitlement, risk-gate, compliance, scoring, policy, and state-machine kernel where illegal states must be unrepresentable — compiled `%default total` with QTT `0`-erased proofs (zero runtime cost, zero `believe_me`/`assert_total`/`unsafePerformIO`/`assert_smaller`/`assert_unreachable`/`partial`, arbitrary-precision GMP `Integer`, Perceus RC, no GC, statically bounded stack) to:
  1. **Freestanding zero-import `wasm64-unknown-unknown` libraries** (`~7–34 KiB`, `WebAssembly.Module.imports(mod).length === 0`, `~0.8–2.4 µs/call`, `0` memory growth across `100k` calls, `idris2ts` IDRC contract).
  2. **Persistent `--stdin-loop` `libc`-only native x86-64 PIE workers** (`repeatPow2 30 stepStdin` + `fflush stdout`, `~430–625 KiB`, **`~5.5–18 µs/call`**, `60k–150k calls/s`, `--checked` Perceus UAF/leak verified).
- **Use `#![no_std]` Rust libraries INSIDE Idris via `rust2idris` (`--rust-package`):** Whenever pure Idris would be suboptimal for low-level primitives (cryptography `sha2`/`hmac`/`blake3`, math `libm`, byte scanning `memchr`/`crc32fast`, or fixed-protocol zero-copy `driver = "owner"` reactor adapters), bind a locked `#![no_std]` Cargo crate with `~/.local/bin/rust2idris` and link it directly into an `idris-llvm --rust-package <dir> --total --checked` native binary as verified LLVM ThinLTO bitcode (zero IPC, statically stack-bounded, `libc.so.6`-only).
- **Use `#![forbid(unsafe_code)]` Rust `std` hosts AROUND `idris-llvm` for full `crates.io` libraries:** Sockets/TLS/HTTP (`ureq`/`reqwest`/`rustls`/`tiny_http`/`axum`), SQL/DB (`postgres`/`rusqlite`), JSON/compression (`serde_json`/`flate2`/`zstd`), parallel CPU/SIMD (`rayon`, `quant-swing` backtest), and fast CLIs (`money-mem-fast`, `service-guard-fast`) — delegating all pure decisions/risk/accounting/policy to `%default total` `idris-llvm` via persistent `--stdin-loop` (`~6–10 µs`) or `0`-import Wasm64 (`~1–2 µs`).
- **Python ONLY for external GPU/ML/SDK ecosystems:** PyTorch/RTX 5080 training loops, Apify SDK, and existing web wrappers (whose pure billing/compliance/scoring kernels still run in `idris-llvm`).

## Commands (`~/.local/bin/idris-llvm` & `~/.local/bin/rust2idris`)

Both wrappers on `PATH` pin P-core 0 (`taskset -c 0`), resolve `~/.local/share/idris-llvm/current`, and configure toolchains automatically.

```sh
idris-llvm --total --library --target=wasm64-unknown-unknown --source-dir <dir> <dir>/Kernel.idr -o <dir>/kernel.wasm
idris-llvm --total --source-dir <dir> <dir>/Main.idr -o <dir>/kernel-native
idris-llvm --total --checked --source-dir <dir> <dir>/Main.idr -o <dir>/kernel-checked
idris-llvm --total --check --source-dir <dir> <dir>/Core.idr
rust2idris generate --host native --manifest <crate>/RustImports.toml --out <pkg>
rust2idris verify --out <pkg>
idris-llvm --rust-package <pkg> --total --checked Main.idr -o <bin>
```

## Module Layout & Empirical Gotchas

1. **Split `Core.idr` from `Kernel.idr`:** `--library` requires fixed-width boundary types (`Bits8`, `Bits32`, `Int64`, `String`) on every exported symbol in the root module. Put arbitrary-precision `Integer`/`Nat` proofs (`BalanceProof`, `ClaimProof`, `ScreeningProof`, `RiskDecision`) in `Core.idr`, and have `Kernel.idr` export only the thin wire-safe wrappers that cast into `Core.idr`.
2. **Alphabetical Wasm64 `IDRC` method IDs:** `idris-llvm --library` assigns Wasm64 method IDs (`api.begin(methodId, len)`) in **alphabetical order of exported function names**, not source declaration order. Always verify against `WebAssembly.Module.customSections(mod, "idris2ts")`.
3. **Entry module matches filename:** Executable roots require `module <Stem>` matching `<Stem>.idr` (e.g., `Main.idr -> module Main`, `RiskGateMain.idr -> module RiskGateMain`).
4. **Mandatory Wasm64 verification checks (Node 24+):** Assert `WebAssembly.Module.imports(mod).length === 0`, `customSections(mod, "idris2ts").length === 1`, exact SHA-256, functional proof verdicts, and constant `api.memory.grow(0n)` across repeated Perceus-RC calls.
5. **Toolchain pin hygiene:** Upstream `bjornpagen/idris-llvm` (`/home/w/code/idris-llvm`) has no CI and `origin/main` can break mid-refactor. `~/.local/share/idris-llvm/current` pins the verified green hosted build (`de6820c2`, LLVM 24; upstream publishes atomic generations via `build/hosted/current.run`). Before updating `current`, verify a clean `./dev build` and `./dev uop-check` on P-core 0 (`taskset -c 0 ./dev build`) and re-run native + Wasm64 kernel tests.

## Canonical Reference

- Live production kernel & Node 24 Wasm64 verifier: `/home/w/code/verify/kernel/` (`VerifyCore.idr`, `VerifyKernel.idr`, `Main.idr`, `verify_kernel.wasm`) and `https://verify.neuramance.com/.well-known/verify-kernel.wasm`.
- Differential `RiskGate` oracle & benchmark harness: `/home/w/.cache/money-sprint/idris-verify-kernel/{test_wasm64.mjs,diff_risk_gate.py}`.
