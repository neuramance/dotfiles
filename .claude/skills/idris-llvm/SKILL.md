---
name: idris-llvm
description: Compile %default total Idris 2 dependent-type verification, compliance, accounting, and risk-gate kernels via LLVM 24 to freestanding zero-import Wasm64 libraries and libc-only native x86-64 binaries using ~/.local/bin/idris-llvm.
---

# `idris-llvm` Formal Verification Kernels

## Default Boundary (YES vs. NO)

- **Default YES:** High-stakes decision and verification kernels where illegal verdicts must be unrepresentable — accounting equations, exact-cent claims, sanctions/exclusion clearance, paper-only defined-risk gates, and air-gapped client-verifiable compliance receipts.
  - Compiles `%default total`, QTT `0`-erased proofs (zero runtime cost, zero `believe_me`/`assert_total`/`unsafePerformIO`, arbitrary-precision GMP `Integer`, Perceus RC, no GC, statically bounded stack) to:
    1. **Freestanding zero-import `wasm64-unknown-unknown` libraries** (`~23 KiB`, `WebAssembly.Module.imports(mod).length === 0`, `~1.2 µs/call`, `0` memory growth across `100k` calls, `idris2ts` IDRC contract).
    2. **`libc`-only native x86-64 PIE binaries** (`~456 KiB`, `~0.7 ms` cold exec, exact GMP precision beyond IEEE `f64` `2^53`).
- **Hard NO:** Do not rewrite hot Rust systems (`quant-swing` backtest engine), HTTP/MCP orchestration servers, or Python/PyTorch/C23 ML training loops (`~0.7–1.5 s` single-file compile, `no_std`-only `rust2idris`, no consumer Blackwell `sm_120` PTX, open compiler `TODO #4`).

## Commands (`~/.local/bin/idris-llvm`)

`idris-llvm` on `PATH` automatically pins P-core 0 (`taskset -c 0`, preventing Chez 10.4.1 hybrid-core `SIGILL`), injects `--prefix`, and passes `--tool-processes=1` for native links only.

```sh
idris-llvm --total --library --target=wasm64-unknown-unknown --source-dir <dir> <dir>/Kernel.idr -o <dir>/kernel.wasm
idris-llvm --total --source-dir <dir> <dir>/Main.idr -o <dir>/kernel-native
idris-llvm --total --check --source-dir <dir> <dir>/Core.idr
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
