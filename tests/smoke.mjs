import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  initSync,
  Archive,
  compress,
  decompress,
  detect_format,
  create_archive,
  list_codecs,
  Cabinet,
  Chm,
  Lit,
  Hlp,
  InstallShieldHeader,
  kwaj_extract,
  kwaj_compression,
  szdd_extract,
  szdd_format,
  oab_decompress_full,
  extraction,
  engineVersion,
} from "../pkg/index.js";

const fixture = (name) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));

initSync({
  module: readFileSync(new URL("../pkg/omnizip_wasm_bg.wasm", import.meta.url)),
});

const pkg = JSON.parse(readFileSync(new URL("../pkg/package.json", import.meta.url)));
assert.equal(engineVersion(), "1.0.0");
assert.equal(engineVersion(), pkg.engineVersion);
assert.equal(pkg.version, "1.0.0");

// CAB
const cabData = fixture("simple_none.cab");
assert.equal(detect_format(cabData), "cab");
const cab = new Cabinet(cabData);
const files = cab.files();
assert.ok(files.length > 0);
const content = cab.extract(0);
assert.ok(content.length > 0);
assert.deepEqual(cab.extract_by_name(files[0].name), content);
assert.equal(Cabinet.search(cabData).length, 1);

// CHM
const chmData = fixture("bindings/imlib2.chm");
assert.equal(detect_format(chmData), "chm");
const chm = new Chm(chmData);
assert.ok(chm.files().length > 0);
assert.ok(chm.extract("index.html") !== undefined);

// LIT, HLP, KWAJ, SZDD, OAB and InstallShield header
const lit = new Lit(fixture("lit_lzx.lit"));
assert.deepEqual(Buffer.from(lit.extract("/data/readme.txt")), Buffer.from("plain section-0 readme\n"));
const hlp = new Hlp(fixture("bindings/se.hlp"));
assert.equal(hlp.format_name(), "winhelp4");
assert.ok(hlp.extract("|SYSTEM") !== undefined);

assert.equal(kwaj_compression(fixture("bindings/f00.kwj")), "None");
assert.deepEqual(
  Buffer.from(kwaj_extract(fixture("bindings/f00.kwj"))),
  Buffer.from(fixture("bindings/f00.out")),
);
assert.equal(szdd_format(fixture("bindings/sample.szdd")), "normal");
assert.deepEqual(
  Buffer.from(szdd_extract(fixture("bindings/sample.szdd"))),
  Buffer.from(fixture("bindings/sample.out")),
);
assert.deepEqual(
  Buffer.from(oab_decompress_full(fixture("bindings/test_simple.oab"))),
  Buffer.from("Hello, World! This is a test file.\n"),
);
const isHeader = new InstallShieldHeader(fixture("installshield/v5_basic/data1.hdr"));
assert.equal(isHeader.major_version(), 5);
assert.equal(isHeader.directories().length, 1);

// recursive archive extraction
const zipData = fixture("hello.zip");
assert.equal(extraction.detect(zipData), "zip");
const expected = [
  ["hello.txt", "hello\n"],
  ["dir/nested.txt", "nested\n"],
];
for (const [fn, label] of [
  [extraction.extract, "extract"],
  [extraction.extractRecursive, "extractRecursive"],
]) {
  const got = fn(zipData, "hello.zip").map((f) => [f.path, Buffer.from(f.content).toString()]);
  assert.deepEqual(got, expected, label);
}
assert.throws(() => extraction.extract(new TextEncoder().encode("not an archive"), "plain.txt"));

// codecs
const payload = new Uint8Array(8192).map((_, i) => (i * 31) & 0xff);
for (const codec of ["zstd", "xz", "bzip2", "brotli", "gzip", "lz4", "snappy", "deflate", "ppmd7", "ppmd8"]) {
  const compressed = compress(payload, codec, undefined);
  assert.ok(compressed.length > 0, `${codec} compress empty`);
  assert.deepEqual(Buffer.from(decompress(compressed, codec, undefined)), Buffer.from(payload), codec);
}
assert.ok(list_codecs().includes("zstd"));

// archives
const archiveBytes = create_archive(
  {
    "hello.txt": new Uint8Array(Buffer.from("hello\n")),
    "dir/data.bin": new Uint8Array(Buffer.from([1, 2, 3, 4])),
  },
  "zip",
);
assert.equal(detect_format(archiveBytes), "zip");
const archive = new Archive(archiveBytes, undefined);
assert.deepEqual(archive.names().sort(), ["dir/data.bin", "hello.txt"]);
assert.deepEqual(Buffer.from(archive.read_by_name("hello.txt")), Buffer.from("hello\n"));
const extracted = archive
  .extract()
  .map((f) => [f.path, Buffer.from(f.content).toString("hex")])
  .sort((a, b) => a[0].localeCompare(b[0]));
assert.deepEqual(extracted, [
  ["dir/data.bin", "01020304"],
  ["hello.txt", "68656c6c6f0a"],
]);


// deterministic output: same input and level produce identical bytes
const detPayload = new Uint8Array(4096).map((_, i) => (i * 17 + 9) & 0xff);
for (const codec of ["zstd", "xz", "bzip2", "brotli", "gzip", "lz4", "snappy", "deflate"]) {
  const first = compress(detPayload, codec, 6);
  const second = compress(detPayload, codec, 6);
  assert.deepEqual(first, second, `${codec} output changed between encodes`);
  assert.deepEqual(Buffer.from(decompress(first, codec, undefined)), Buffer.from(detPayload), codec);
}

const detEntries = { "a.txt": new Uint8Array(Buffer.from("alpha")), "dir/b.bin": new Uint8Array([1, 2, 3, 4]) };
for (const format of ["zip", "tar"]) {
  const first = create_archive(detEntries, format);
  const second = create_archive(detEntries, format);
  assert.deepEqual(first, second, `${format} archive bytes changed between creates`);
  const arc2 = new Archive(first, undefined);
  assert.deepEqual(arc2.names().sort(), ["a.txt", "dir/b.bin"]);
}

console.log("node smoke ok: omnizip (codecs + archive formats + extraction + determinism)");
