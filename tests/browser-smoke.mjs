// Browser bootstrap smoke test: loads the built WebAssembly package in Chromium
// through the default async init() path (not Node's initSync), tests
// streaming and Web Worker usage, and cross-checks deterministic bytes
// against the same package executed in Node.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import {
  initSync as nodeInitSync,
  compress as nodeCompress,
  create_archive as nodeCreateArchive,
} from "../pkg/index.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".txt": "text/plain",
};

nodeInitSync({
  module: fs.readFileSync(path.join(ROOT, "pkg/omnizip_wasm_bg.wasm")),
});
const parityPayload = new TextEncoder().encode("browser smoke payload ".repeat(20));
const parityZipInput = { "a.txt": new Uint8Array([97, 10]) };
const hexOf = (bytes) => Buffer.from(bytes).toString("hex");
const nodeZstdHex = hexOf(nodeCompress(parityPayload, "zstd", 3));
const nodeZipHex = hexOf(nodeCreateArchive(parityZipInput, "zip"));

const pageHtml = `<!doctype html>
<meta charset="utf-8" />
<script type="module">
  import init, {
    compress,
    decompress,
    create_archive,
    Archive,
    extraction,
    streams,
    compressStream,
    decompressStream,
    createArchiveStream,
    extractArchiveStream,
    StreamEncoder,
    StreamDecoder,
  } from "/pkg/index.js";
  const hex = (bytes) =>
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const readAll = async (readable) => {
    const reader = readable.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  };
  const readableFrom = (chunks) =>
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
  try {
    await init();
    const payload = new TextEncoder().encode("browser smoke payload ".repeat(20));
    const first = compress(payload, "zstd", 3);
    const second = compress(payload, "zstd", 3);
    if (first.length !== second.length || first.some((b, i) => b !== second[i])) throw new Error("non-deterministic compress");
    if (hex(first) !== "${nodeZstdHex}") throw new Error("browser/Node zstd output mismatch");
    const plain = decompress(first, "zstd");
    if (plain.length !== payload.length) throw new Error("round-trip length");
    const brotli = compress(payload, "brotli", 5);
    const brotliPlain = decompress(brotli, "brotli");
    if (brotliPlain.length !== payload.length) throw new Error("brotli round-trip length");
    for (let i = 0; i < payload.length; i += 1) {
      if (brotliPlain[i] !== payload[i]) throw new Error("brotli round-trip content mismatch");
    }
    const zipA = create_archive({ "a.txt": new Uint8Array([97, 10]) }, "zip");
    const zipB = create_archive({ "a.txt": new Uint8Array([97, 10]) }, "zip");
    if (zipA.length !== zipB.length || zipA.some((b, i) => b !== zipB[i])) throw new Error("non-deterministic archive");
    if (hex(zipA) !== "${nodeZipHex}") throw new Error("browser/Node archive output mismatch");
    const arc = new Archive(zipA);
    if (arc.read_by_name("a.txt")[0] !== 97) throw new Error("archive read");
    const files = extraction.extract(zipA, "a.zip");
    if (files.length !== 1) throw new Error("extraction");

    // Web Streams adapters: chunked input must match one-shot bytes.
    const chunks = [payload.slice(0, 7), payload.slice(7, 100), payload.slice(100)];
    const streamed = await readAll(compressStream(readableFrom(chunks), "zstd", 3));
    if (hex(streamed) !== hex(first)) throw new Error("stream compress mismatch");
    const streamedPlain = await readAll(decompressStream(readableFrom([streamed]), "zstd"));
    if (streamedPlain.length !== payload.length) throw new Error("stream decompress mismatch");
    const streamedZip = await readAll(
      createArchiveStream({ "a.txt": new Uint8Array([97, 10]) }, "zip"),
    );
    if (hex(streamedZip) !== hex(zipA)) throw new Error("stream archive mismatch");
    const streamedFiles = [];
    const fileReader = extractArchiveStream(readableFrom([zipA]), "a.zip").getReader();
    for (;;) {
      const { done, value } = await fileReader.read();
      if (done) break;
      streamedFiles.push(value);
    }
    if (streamedFiles.length !== 1 || streamedFiles[0].path !== "a.txt" || streamedFiles[0].content[0] !== 97) {
      throw new Error("stream extraction mismatch");
    }
    const pipeOut = await readAll(readableFrom(chunks).pipeThrough(streams.compressTransform("zstd", 3)));
    if (hex(pipeOut) !== hex(first)) throw new Error("compressTransform mismatch");

    // Incremental wasm state: push() emits gzip output before finish().
    const zeros = new Uint8Array(400000);
    const gzipEnc = new StreamEncoder("gzip", 3);
    const gzipHead = gzipEnc.push(zeros, false);
    if (gzipHead.byteLength === 0) throw new Error("gzip StreamEncoder produced no output before finish");
    const gzipTail = gzipEnc.push(new Uint8Array(0), true);
    gzipEnc.free();
    if (gzipTail.byteLength === 0) throw new Error("gzip StreamEncoder finish produced no trailer");
    const gzipAll = new Uint8Array(gzipHead.byteLength + gzipTail.byteLength);
    gzipAll.set(gzipHead, 0);
    gzipAll.set(gzipTail, gzipHead.byteLength);
    const gzipDec = new StreamDecoder("gzip", zeros.length);
    const gzipPlain = gzipDec.push(gzipAll, true);
    gzipDec.free();
    if (gzipPlain.byteLength !== zeros.length || gzipPlain[123456] !== 0) {
      throw new Error("gzip StreamDecoder roundtrip mismatch");
    }

    // Web Worker: module import + init() inside the worker, transfer back bytes.
    const worker = new Worker("/tests/worker-example.mjs", { type: "module" });
    const workerReply = await new Promise((resolve, reject) => {
      worker.onmessage = (event) => resolve(event.data);
      worker.onerror = (event) => reject(new Error(event.message || "worker error"));
      const copy = payload.slice();
      worker.postMessage({ id: 1, data: copy.buffer, codec: "zstd", level: 3 }, [copy.buffer]);
    });
    worker.terminate();
    if (!workerReply.ok) throw new Error("worker failed: " + workerReply.error);
    if (hex(workerReply.compressed) !== hex(first)) throw new Error("worker/browser output mismatch");

    window.__smoke = { ok: true };
  } catch (error) {
    window.__smoke = { ok: false, error: String(error && error.stack || error) };
  }
</script>`;

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || "/").split("?")[0]);
  if (url === "/" || url === "/index.html") {
    res.writeHead(200, { "Content-Type": MIME[".html"] });
    res.end(pageHtml);
    return;
  }
  const file = path.resolve(ROOT, `.${url}`);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.__smoke !== undefined, null, { timeout: 60000 });
  const result = await page.evaluate(() => window.__smoke);
  if (!result.ok) {
    console.error(result.error);
    process.exitCode = 1;
  } else {
    console.log(
      "browser smoke ok: omnizip wasm async init + codecs + archive + extraction + streams + worker + Node parity",
    );
  }
} finally {
  await browser.close();
  server.close();
}
