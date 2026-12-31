#!/usr/bin/env node
// WASM release budget check for the built npm payload (./pkg).
//
// Measures the published-size surface (wasm raw/gzip, glue JS raw/gzip,
// total declared package files), a cold-start probe in a fresh Node
// process, peak RSS for the probe, first-operation zstd throughput, and
// informational comparisons against node:zlib's zstd and Web
// CompressionStream gzip. Exits non-zero when a budget in
// scripts/wasm-budget.json is exceeded.
//
//   node scripts/wasm-budget.mjs
//   node scripts/wasm-budget.mjs --json wasm-budget.json
//   node scripts/wasm-budget.mjs --runtime-samples 1 --skip-runtime
//
// Zero new dependencies: Node >= 20 built-ins only.

import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as zlib from "node:zlib";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

const parseArgs = (argv) => {
  const opts = {
    pkgDir: path.join(REPO_ROOT, "pkg"),
    budgetPath: path.join(SCRIPT_DIR, "wasm-budget.json"),
    jsonPath: null,
    runtimeSamples: 3,
    skipRuntime: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/wasm-budget.mjs [--pkg-dir DIR] " +
          "[--budget FILE] [--json FILE] [--runtime-samples N] [--skip-runtime]",
      );
      process.exit(0);
    } else if (arg === "--pkg-dir") {
      opts.pkgDir = path.resolve(argv[++i]);
    } else if (arg === "--budget") {
      opts.budgetPath = path.resolve(argv[++i]);
    } else if (arg === "--json") {
      opts.jsonPath = path.resolve(argv[++i]);
    } else if (arg === "--runtime-samples") {
      opts.runtimeSamples = Number(argv[++i]);
    } else if (arg === "--skip-runtime") {
      opts.skipRuntime = true;
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  if (!Number.isFinite(opts.runtimeSamples) || opts.runtimeSamples < 1) {
    throw new Error("--runtime-samples must be >= 1");
  }
  return opts;
};

const gzipBytes = (buffer) => zlib.gzipSync(buffer, { level: 9 }).length;

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
};

const measureSizes = (pkgDir) => {
  const pkgJson = JSON.parse(
    readFileSync(path.join(pkgDir, "package.json"), "utf8"),
  );
  const wasmPath = path.join(pkgDir, "omnizip_wasm_bg.wasm");
  const jsPath = path.join(pkgDir, "omnizip_wasm.js");
  const wasm = readFileSync(wasmPath);
  const js = readFileSync(jsPath);
  let packageBytes = 0;
  for (const file of pkgJson.files || []) {
    packageBytes += statSync(path.join(pkgDir, file)).size;
  }
  return {
    version: pkgJson.version,
    files: pkgJson.files || [],
    sizes: {
      wasm_raw_bytes: wasm.length,
      wasm_gzip_bytes: gzipBytes(wasm),
      glue_js_raw_bytes: js.length,
      glue_js_gzip_bytes: gzipBytes(js),
      package_bytes: packageBytes,
    },
  };
};

const probeSource = (pkgDir) => `
import * as zlib from "node:zlib";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const pkgDir = ${JSON.stringify(pkgDir)};
const payload = new Uint8Array(131072);
for (let i = 0; i < payload.length; i += 1) payload[i] = (i * 31 + 7) & 0xff;

const start = performance.now();
const mod = await import(${JSON.stringify(pathToFileURL(path.join(pkgDir, "index.js")).href)});
const imported = performance.now();
const wasmBytes = readFileSync(join(pkgDir, "omnizip_wasm_bg.wasm"));
mod.initSync({ module: wasmBytes });
const inited = performance.now();

const compressed = mod.compress(payload, "zstd", 3);
const compressedAt = performance.now();
const plain = mod.decompress(compressed, "zstd");
const afterZstd = performance.now();
const gzStart = performance.now();
const wasmGzip = mod.compress(payload, "gzip", 6);
const wasmGzipMs = performance.now() - gzStart;
const done = performance.now();

let nodeZstd = null;
if (typeof zlib.zstdCompressSync === "function") {
  const t0 = performance.now();
  const out = zlib.zstdCompressSync(Buffer.from(payload));
  nodeZstd = { ms: performance.now() - t0, bytes: out.length };
}
let compressionStream = null;
if (typeof CompressionStream === "function") {
  try {
    const t0 = performance.now();
    const stream = new CompressionStream("gzip");
    const writer = stream.writable.getWriter();
    await writer.write(payload);
    await writer.close();
    const out = new Uint8Array(await new Response(stream.readable).arrayBuffer());
    compressionStream = { ms: performance.now() - t0, bytes: out.length };
  } catch (error) {
    compressionStream = { error: String(error) };
  }
}

process.stdout.write(JSON.stringify({
  ok: plain.length === payload.length,
  import_ms: imported - start,
  init_ms: inited - imported,
  first_op_ms: compressedAt - inited,
  cold_start_ms: done - start,
  compress_ms: compressedAt - inited,
  decompress_ms: afterZstd - compressedAt,
  payload_bytes: payload.length,
  wasm_zstd_bytes: compressed.length,
  wasm_gzip_bytes: wasmGzip.length,
  wasm_gzip_ms: wasmGzipMs,
  rss_bytes: process.memoryUsage().rss,
  node_zlib_zstd: nodeZstd,
  compression_stream_gzip: compressionStream,
}));
`;

const measureRuntime = (pkgDir, samples) => {
  const probe = probeSource(pkgDir);
  const runs = [];
  for (let i = 0; i < samples; i += 1) {
    const output = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", probe],
      { encoding: "utf8", timeout: 120000 },
    );
    const parsed = JSON.parse(output.trim().split("\n").pop());
    if (!parsed.ok) {
      throw new Error(`cold-start probe failed on sample ${i + 1}`);
    }
    runs.push(parsed);
  }
  const compressMs = median(runs.map((run) => run.compress_ms));
  const mibPerSecond =
    compressMs > 0
      ? runs[0].payload_bytes / (1024 * 1024) / (compressMs / 1000)
      : Number.POSITIVE_INFINITY;
  const first = runs[0];
  return {
    samples: runs.length,
    cold_start_ms: median(runs.map((run) => run.cold_start_ms)),
    import_ms: median(runs.map((run) => run.import_ms)),
    init_ms: median(runs.map((run) => run.init_ms)),
    first_op_ms: median(runs.map((run) => run.first_op_ms)),
    compress_ms: compressMs,
    decompress_ms: median(runs.map((run) => run.decompress_ms)),
    compress_mib_per_s: mibPerSecond,
    rss_bytes: median(runs.map((run) => run.rss_bytes)),
    payload_bytes: first.payload_bytes,
    wasm_zstd_bytes: first.wasm_zstd_bytes,
    comparison: {
      wasm_zstd: { ms: compressMs, bytes: first.wasm_zstd_bytes },
      wasm_gzip: { ms: first.wasm_gzip_ms, bytes: first.wasm_gzip_bytes },
      node_zlib_zstd: first.node_zlib_zstd,
      compression_stream_gzip: first.compression_stream_gzip,
    },
  };
};

const formatBytes = (value) => `${(value / 1024).toFixed(1)} KiB`;
const formatNumber = (value, digits = 2) =>
  Number.isFinite(value) ? value.toFixed(digits) : String(value);

const main = () => {
  const opts = parseArgs(process.argv.slice(2));
  const budget = JSON.parse(readFileSync(opts.budgetPath, "utf8"));
  const artifact = measureSizes(opts.pkgDir);
  const runtime = opts.skipRuntime
    ? null
    : measureRuntime(opts.pkgDir, opts.runtimeSamples);

  const checks = [];
  const addCheck = (name, actual, limit, pass) => {
    checks.push({ name, actual, limit, pass });
  };
  for (const key of [
    "wasm_raw_bytes",
    "wasm_gzip_bytes",
    "glue_js_raw_bytes",
    "glue_js_gzip_bytes",
    "package_bytes",
  ]) {
    if (budget[key] !== undefined) {
      addCheck(
        key,
        artifact.sizes[key],
        budget[key],
        artifact.sizes[key] <= budget[key],
      );
    }
  }
  if (runtime) {
    addCheck(
      "cold_start_ms",
      runtime.cold_start_ms,
      budget.cold_start_ms,
      runtime.cold_start_ms <= budget.cold_start_ms,
    );
    addCheck(
      "rss_bytes",
      runtime.rss_bytes,
      budget.rss_bytes,
      runtime.rss_bytes <= budget.rss_bytes,
    );
    addCheck(
      "compress_mib_per_s",
      runtime.compress_mib_per_s,
      budget.min_compress_mib_per_s,
      runtime.compress_mib_per_s >= budget.min_compress_mib_per_s,
    );
  }
  const ok = checks.every((check) => check.pass);

  console.log(
    `WASM release budget check: omnizip pkg ${artifact.version} (${opts.pkgDir})`,
  );
  console.log(
    "metric                      actual          budget          status",
  );
  for (const check of checks) {
    const actual = check.name === "rss_bytes"
      ? formatBytes(check.actual)
      : check.name.endsWith("_bytes")
        ? `${check.actual} (${formatBytes(check.actual)})`
        : formatNumber(check.actual, 2);
    const limit = check.name === "rss_bytes"
      ? formatBytes(check.limit)
      : check.name.endsWith("_bytes")
        ? `${check.limit} (${formatBytes(check.limit)})`
        : formatNumber(check.limit, 2);
    console.log(
      `${check.name.padEnd(27)} ${String(actual).padEnd(15)} ` +
        `${String(limit).padEnd(15)} ${check.pass ? "PASS" : "FAIL"}`,
    );
  }
  if (runtime) {
    const comparison = runtime.comparison;
    console.log("");
    console.log(
      `cold start ${formatNumber(runtime.cold_start_ms)} ms ` +
        `(import ${formatNumber(runtime.import_ms)} ms, ` +
        `init ${formatNumber(runtime.init_ms)} ms, ` +
        `first op ${formatNumber(runtime.first_op_ms)} ms), ` +
        `rss ${formatBytes(runtime.rss_bytes)}`,
    );
    console.log(
      `zstd 128 KiB: wasm ${comparison.wasm_zstd.bytes} B in ` +
        `${formatNumber(comparison.wasm_zstd.ms)} ms` +
        (comparison.node_zlib_zstd
          ? `; node:zlib zstd ${comparison.node_zlib_zstd.bytes} B in ` +
            `${formatNumber(comparison.node_zlib_zstd.ms)} ms`
          : "; node:zlib zstd unavailable"),
    );
    console.log(
      `gzip 128 KiB: wasm ${comparison.wasm_gzip.bytes} B in ` +
        `${formatNumber(comparison.wasm_gzip.ms)} ms` +
        (comparison.compression_stream_gzip &&
        comparison.compression_stream_gzip.error
          ? `; CompressionStream unavailable (${comparison.compression_stream_gzip.error})`
          : comparison.compression_stream_gzip
            ? `; CompressionStream gzip ` +
              `${comparison.compression_stream_gzip.bytes} B in ` +
              `${formatNumber(comparison.compression_stream_gzip.ms)} ms`
            : "; CompressionStream unavailable"),
    );
  }
  console.log(ok ? "WASM budget check PASS" : "WASM budget check FAIL");

  if (opts.jsonPath) {
    const report = {
      timestamp: new Date().toISOString(),
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      package: artifact,
      runtime,
      budget,
      checks,
      ok,
    };
    writeFileSync(opts.jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (!ok) {
    process.exitCode = 1;
  }
};

main();
