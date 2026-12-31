// Browser bootstrap smoke test: loads the built WebAssembly package in Chromium
// through the default async init() path (not Node's initSync).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".txt": "text/plain",
};

const pageHtml = `<!doctype html>
<meta charset="utf-8" />
<script type="module">
  import init, { compress, decompress, create_archive, Archive, extraction } from "/pkg/index.js";
  try {
    await init();
    const payload = new TextEncoder().encode("browser smoke payload ".repeat(20));
    const first = compress(payload, "zstd", 3);
    const second = compress(payload, "zstd", 3);
    if (first.length !== second.length || first.some((b, i) => b !== second[i])) throw new Error("non-deterministic compress");
    const plain = decompress(first, "zstd");
    if (plain.length !== payload.length) throw new Error("round-trip length");
    const zipA = create_archive({ "a.txt": new Uint8Array([97, 10]) }, "zip");
    const zipB = create_archive({ "a.txt": new Uint8Array([97, 10]) }, "zip");
    if (zipA.length !== zipB.length || zipA.some((b, i) => b !== zipB[i])) throw new Error("non-deterministic archive");
    const arc = new Archive(zipA);
    if (arc.read_by_name("a.txt")[0] !== 97) throw new Error("archive read");
    const files = extraction.extract(zipA, "a.zip");
    if (files.length !== 1) throw new Error("extraction");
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
  await page.waitForFunction(() => window.__smoke !== undefined, null, { timeout: 30000 });
  const result = await page.evaluate(() => window.__smoke);
  if (!result.ok) {
    console.error(result.error);
    process.exitCode = 1;
  } else {
    console.log("browser smoke ok: omnizip wasm async init + codecs + archive + extraction");
  }
} finally {
  await browser.close();
  server.close();
}
