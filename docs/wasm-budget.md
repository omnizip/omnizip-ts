# WASM release budgets

`scripts/wasm-budget.mjs` is the release budget gate for the published
npm payload (`./pkg`, built by `scripts/build-npm-package.sh`). It uses
only Node built-ins, measures the package-size surface and a cold-start
probe in a fresh Node process, compares against `node:zlib` zstd and Web
`CompressionStream`, and fails the run when a threshold in
`scripts/wasm-budget.json` is exceeded.

## Running

```bash
bash scripts/build-npm-package.sh   # build ./pkg
node scripts/wasm-budget.mjs        # size + runtime budgets, exits 1 on failure
node scripts/wasm-budget.mjs --json wasm-budget.json
node scripts/wasm-budget.mjs --runtime-samples 1 --skip-runtime
```

It runs in CI after the browser smoke test in `.github/workflows/test.yml`
and before publishing in `.github/workflows/release.yml`.

## Measured baseline

CI run 53088476162 (0.21.164 full bundle with Brotli, and minimal bundle):

| Artifact | Full raw bytes | Full gzip bytes | Minimal raw bytes | Minimal gzip bytes |
|---|---:|---:|---:|---:|
| `omnizip_wasm_bg.wasm` | 2,923,036 | 1,255,160 | 1,568,309 | 615,622 |
| glue `omnizip_wasm.js` | 79,694 | 9,045 | 79,694 | 9,045 |
| declared npm package files | 3,073,228 | — | 1,718,501 | — |

The minimal bundle exports 15 codecs and omits the large optional codec
families while keeping all archive formats. Full-bundle runtime probe
from the same run (Node 24, 128 KiB payload): cold start 35.37 ms (import
2.56 ms, init 9.18 ms, first operation 15.45 ms), RSS 87,416 KiB; zstd
128 KiB was 283 B in 15.45 ms versus `node:zlib` zstd 279 B in 1.55 ms;
gzip 128 KiB was 847 B in 2.37 ms versus Web `CompressionStream` gzip
852 B in 26.66 ms. These timings are shared-runner directional values.
The original 0.21.137 baseline before Brotli was 1,624,320 raw /
642,974 gzip bytes.

Runtime probe on Node 24.24.0, 128 KiB payload, fresh child process
(median of samples): cold start (module import + wasm read + `initSync` +
first zstd compress/decompress), process RSS after the operation, first
operation zstd throughput. The local run used to validate the script ran
on a heavily loaded host, so its wall-clock numbers are upper bounds
rather than a hardware baseline; CI records the real per-run values in
the summary/JSON.

Comparison output emitted by the script (informational, same payload):

- `node:zlib` zstd: `zlib.zstdCompressSync(payload)` when available
  (Node 22.15+/24; on Node 26 it compares against that runtime's zstd
  size and time).
- Web `CompressionStream("gzip")` when available; gzip output size is
  compared with the wasm gzip codec.
- wasm zstd/gzip size and time on the same 128 KiB payload.

These comparison timings are not budgeted because they depend on the
Node runtime and machine; the script prints them and includes them in
the JSON report for trend tracking.

## Budgets

`scripts/wasm-budget.json`:

| Metric | Budget | Basis |
|---|---:|---|
| `wasm_raw_bytes` | 3,500,000 | Captures the full 24-codec bundle with Brotli and the incremental streaming state exports (measured 3,286,967 bytes on 0.21.169 with engine 0.21.169); a feature-trimmed minimal bundle has its own budget |
| `wasm_gzip_bytes` | 1,500,000 | Measured 1,383,111 gzip bytes for the full Brotli bundle on 0.21.169 |
| `glue_js_raw_bytes` | 150,000 | accommodates the longer wrapper and streaming loader with headroom over 86,426 |
| `glue_js_gzip_bytes` | 25,000 | headroom over 9,912 |
| `package_bytes` | 3,700,000 | Measured 3,458,893 bytes for the full Brotli bundle on 0.21.169 |
| `cold_start_ms` | 3,000 | median cold start (import + wasm read + initSync + first operation); generous ceiling for shared CI runners |
| `rss_bytes` | 268,435,456 (256 MiB) | probe process RSS including Node baseline; catches memory blowups |
| `min_compress_mib_per_s` | 1.0 | first 128 KiB zstd compress throughput floor; catches unoptimized/debug artifacts |

The budgets are ceilings, not performance goals. When a legitimate
feature increases the artifact size, update `scripts/wasm-budget.json`
in the same PR with the measured number and rationale — never skip or
weaken the step in CI.

## Feature-trimmed and SIMD builds

`bash scripts/build-minimal-wasm.sh` builds a feature-trimmed bundle into
`pkg-minimal` using the `minimal` Cargo feature. It keeps the common
codecs (zstd, lzma/xz, bzip2, deflate, deflate64, gzip, lz4/lz4hc,
lzfse, snappy, libdeflate, lzma-alone, lzip) and all archive formats, and omits
the large optional codec families (brotli, blosc, flac, fsst, glza,
ppmd, ricepp, zpaq). Its budget is `scripts/wasm-budget-minimal.json` and
CI builds, budgets and smoke-tests it.

The default full artifact is feature-trimmed relative to the full Rust
engine: `omnizip-wasm/Cargo.toml` lists the exact enabled feature set,
including brotli now that codec timing uses the wasm-safe `Clock`
abstraction:
`archive_core`, `blosc`, `brotli`, `bzip2`, `cab`, `chm`, `codecs`,
`cpio`, `deflate64`, `flac`, `fsst`, `glza`, `hlp`, `installshield`,
`iso`, `kwaj`, `lit`, `oab`, `szdd`, `libdeflate`, `lz4`, `lzfse`, `lzma`,
`extraction`, `ole`, `ppmd`, `rar`, `ricepp`, `rpm`, `sevenzip`, `snappy`,
`tar`, `xar`, `zip`, `zpaq`, `zstd`.

### SIMD128

- The default `wasm32-unknown-unknown` build does not enable SIMD.
- An opt-in build is expected to compile with
  `RUSTFLAGS="-C target-feature=+simd128"`; wasm-pack's `wasm-opt` step
  must allow SIMD (`--enable-simd`, or run `wasm-opt` manually after
  `wasm-pack build --no-opt`). SIMD requires a runtime with WebAssembly
  SIMD support (current Chromium/Firefox/Safari and Node 16+).
- This is **not enabled or shipped** in the default artifact and has not
  been benchmarked in this repository. Before enabling it: verify
  byte-identical codec/archive output against the scalar build (encoder
  output is content-addressed by consumers), run the smoke/streaming/
  browser/worker suites on the SIMD package, and measure size/startup with
  `node scripts/wasm-budget.mjs --pkg-dir pkg-simd` under separate
  budgets. SIMD usually raises raw wasm size slightly, so it should have
  its own budget file rather than consuming the default headroom.

### Further feature-trimmed profiles

- The crate currently exposes a single fixed feature list; trimming more
  (for example dropping `flac`, `ricepp`, `zpaq`, `glza` or the Microsoft
  format/extraction features) requires adding Cargo features and
  `#[cfg]`-gating the corresponding `compress`/`decompress` match arms
  and exported classes in `omnizip-wasm/src`, then updating the JS/TS
  declarations and smoke tests. This is not done here; removing features
  changes the public API surface rather than just artifact size.
- A minimal codec-only profile (zstd/lz4/deflate/zip/tar) would be the
  largest win, but must declare its supported codec/format list and keep
  the same deterministic output guarantees. Budget any trimmed profile
  separately and pass `--pkg-dir` to the budget script.
- `wasm-opt -Oz` post-processing can shave size further; measure the
  result with the same budget script instead of estimating.

## Boundaries

- CI currently runs Node 24 (the workflow matrix pin). Node 26's
  `node:zlib` zstd and `CompressionStream` are compared automatically when
  the workflow Node version is updated; the script falls back to
  informational "unavailable" entries when those APIs are absent.
- The size budgets apply to the default scalar artifact. SIMD and
  trimmed-profile artifacts are not produced or published yet; they need
  their own build jobs, output verification, and budget files.
- Startup/RSS budgets are ceilings for CI noise; they are not a
  performance benchmark or a claim about any machine.
