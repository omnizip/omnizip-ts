import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  initSync as initCabriolet,
  Cabinet,
  Chm,
  Lit,
  Hlp,
  InstallShieldHeader,
  detect as detectCabriolet,
  kwaj_extract,
  kwaj_compression,
  szdd_extract,
  szdd_format,
  oab_decompress_full,
} from "../pkg/cabriolet/cabriolet_wasm.js";
import {
  initSync as initExcavate,
  detect as detectExcavate,
  extract,
  extract_recursive,
} from "../pkg/excavate/excavate_wasm.js";

const fixture = (name) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));

initCabriolet({
  module: readFileSync(new URL("../pkg/cabriolet/cabriolet_wasm_bg.wasm", import.meta.url)),
});
initExcavate({
  module: readFileSync(new URL("../pkg/excavate/excavate_wasm_bg.wasm", import.meta.url)),
});

// cabriolet: CAB
const cabData = fixture("simple_none.cab");
assert.equal(detectCabriolet(cabData), "cab");
const cab = new Cabinet(cabData);
const files = cab.files();
assert.ok(files.length > 0);
const content = cab.extract(0);
assert.ok(content.length > 0);
assert.deepEqual(cab.extract_by_name(files[0].name), content);
assert.equal(Cabinet.search(cabData).length, 1);

// cabriolet: CHM
const chmData = fixture("bindings/imlib2.chm");
assert.equal(detectCabriolet(chmData), "chm");
const chm = new Chm(chmData);
assert.ok(chm.files().length > 0);
assert.ok(chm.extract("index.html") !== undefined);

// cabriolet: LIT + HLP + small formats + InstallShield header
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

// excavate
const zipData = fixture("hello.zip");
assert.equal(detectExcavate(zipData), "zip");
const expected = [
  ["hello.txt", "hello\n"],
  ["dir/nested.txt", "nested\n"],
];
for (const [fn, label] of [
  [extract, "extract"],
  [extract_recursive, "extract_recursive"],
]) {
  const got = fn(zipData, "hello.zip").map((f) => [f.path, Buffer.from(f.content).toString()]);
  assert.deepEqual(got, expected, label);
}
assert.throws(() => extract(new TextEncoder().encode("not an archive"), "plain.txt"));

console.log("node smoke ok: omnizip/cabriolet + omnizip/excavate");
