import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  initSync,
  compress,
  decompress,
  create_archive,
  Archive,
  extraction,
  streams,
  compressStream,
  decompressStream,
  compressTransform,
  decompressTransform,
  createArchiveStream,
  extractArchiveStream,
  extractRecursiveArchiveStream,
} from "../pkg/index.js";

initSync({
  module: readFileSync(new URL("../pkg/omnizip_wasm_bg.wasm", import.meta.url)),
});

const fixture = (name) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));

const readableFrom = (chunks) =>
  new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });

const readAllBytes = async (readable) => {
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

const readAllObjects = async (readable) => {
  const reader = readable.getReader();
  const out = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.push(value);
  }
  return out;
};

const hex = (bytes) =>
  Buffer.from(bytes).toString("hex");

const payload = new Uint8Array(16384).map((_, i) => (i * 31 + 7) & 0xff);
const payloadChunks = [
  payload.slice(0, 1),
  payload.slice(1, 1000),
  payload.slice(1000, 1001),
  payload.slice(1001),
];

// Codec streaming: chunk boundaries and empty chunks do not change output.
for (const codec of ["zstd", "gzip", "deflate", "lz4", "xz"]) {
  const expectedCompressed = compress(payload, codec, 3);
  const streamed = await readAllBytes(
    compressStream(readableFrom(payloadChunks), codec, 3),
  );
  assert.deepEqual(streamed, expectedCompressed, `${codec} stream compress`);

  const viaTransform = await readAllBytes(
    readableFrom(payloadChunks).pipeThrough(compressTransform(codec, 3)),
  );
  assert.deepEqual(viaTransform, expectedCompressed, `${codec} transform`);

  const plain = await readAllBytes(
    streams.decompress(readableFrom([expectedCompressed]), codec),
  );
  assert.deepEqual(plain, payload, `${codec} stream decompress`);

  const plain2 = await readAllBytes(
    readableFrom([expectedCompressed.slice(0, 5), expectedCompressed.slice(5)]).pipeThrough(
      decompressTransform(codec, payload.length),
    ),
  );
  assert.deepEqual(plain2, payload, `${codec} decompress transform`);
}

// createArchiveStream accepts byte, stream and async-iterable entries.
const entryBytes = new TextEncoder().encode("entry payload ".repeat(20));
const asyncEntry = (async function* () {
  yield entryBytes.slice(0, 10);
  yield entryBytes.slice(10);
})();
const archiveStream = await readAllBytes(
  streams.createArchive(
    {
      "a.txt": entryBytes,
      "b.txt": readableFrom([entryBytes.slice(0, 4), entryBytes.slice(4)]),
      "c.txt": asyncEntry,
    },
    "zip",
  ),
);
const expectedArchive = create_archive(
  { "a.txt": entryBytes, "b.txt": entryBytes, "c.txt": entryBytes },
  "zip",
);
assert.deepEqual(archiveStream, expectedArchive, "createArchiveStream bytes");
const archiveStreamArc = new Archive(archiveStream);
assert.deepEqual(archiveStreamArc.names().sort(), ["a.txt", "b.txt", "c.txt"]);
assert.deepEqual(archiveStreamArc.read_by_name("b.txt"), entryBytes);

// extractArchiveStream matches extraction.extract.
const zipData = fixture("hello.zip");
const extracted = await readAllObjects(
  extractArchiveStream(readableFrom([zipData.slice(0, 20), zipData.slice(20)]), "hello.zip"),
);
assert.deepEqual(
  extracted.map((f) => [f.path, Buffer.from(f.content).toString()]),
  extraction.extract(zipData, "hello.zip").map((f) => [
    f.path,
    Buffer.from(f.content).toString(),
  ]),
);

// extractRecursiveArchiveStream expands nested archives.
const innerZip = create_archive(
  { "inner.txt": new TextEncoder().encode("nested\n") },
  "zip",
);
const outerZip = create_archive({ "inner.zip": innerZip, "top.txt": new TextEncoder().encode("top\n") }, "zip");
const recursive = await readAllObjects(
  extractRecursiveArchiveStream(readableFrom([outerZip]), "outer.zip"),
);
const recursiveMap = new Map(
  recursive.map((f) => [f.path, Buffer.from(f.content).toString()]),
);
assert.equal(recursiveMap.get("top.txt"), "top\n");
assert.equal(recursiveMap.get("inner.zip/inner.txt"), "nested\n");

// Errors surface as stream errors rather than hanging.
await assert.rejects(async () => {
  await readAllBytes(streams.compress(readableFrom([payload]), "no-such-codec"));
});
await assert.rejects(async () => {
  await readAllBytes(streams.decompress(readableFrom([new Uint8Array([1, 2, 3])]), "zstd"));
});

// Determinism across two independent stream runs (Node-side parity check).
const first = await readAllBytes(compressStream(readableFrom(payloadChunks), "zstd", 3));
const second = await readAllBytes(compressStream(readableFrom([payload]), "zstd", 3));
assert.equal(hex(first), hex(second), "stream compression is deterministic");

console.log("streaming smoke ok: codecs + archives + recursive + errors");
