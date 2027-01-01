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
  StreamEncoder,
  StreamDecoder,
  streaming_encoder_codecs,
  streaming_decoder_codecs,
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

const concatBytes = (chunks) => {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
};

const withTimeout = (promise, ms, message) =>
  Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error(message)), ms);
      if (typeof timer.unref === "function") timer.unref();
    }),
  ]);

const readAllBytes = async (readable) => {
  const reader = readable.getReader();
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return concatBytes(chunks);
};

const readAllChunks = async (readable) => {
  const reader = readable.getReader();
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return chunks;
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

const hex = (bytes) => Buffer.from(bytes).toString("hex");

const makePayload = (length, seed = 7) => {
  const out = new Uint8Array(length);
  let x = seed >>> 0;
  for (let i = 0; i < length; i += 1) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = (x >>> 16) & 0xff;
  }
  return out;
};

const payload = new Uint8Array(16384).map((_, i) => (i * 31 + 7) & 0xff);
const payloadChunks = [
  payload.slice(0, 1),
  payload.slice(1, 1000),
  payload.slice(1000, 1001),
  payload.slice(1001),
];

const incrementalCodecs = ["bzip2", "deflate", "gzip", "lzfse", "zstd"];

// Capability lists exported by the wasm module match what the Web Streams
// adapters run incrementally.
assert.deepEqual(
  [...streaming_encoder_codecs()].sort(),
  [...incrementalCodecs].sort(),
  "streaming encoder codec list",
);
assert.deepEqual(
  [...streaming_decoder_codecs()].sort(),
  [...incrementalCodecs].sort(),
  "streaming decoder codec list",
);

// 1. Incremental codecs: chunk boundaries and empty chunks do not change the
// decoded output, one-shot and streaming decode cross-compatibly, and the
// streamed output is deterministic across push partitions.
for (const codec of incrementalCodecs) {
  const viaStream = await readAllBytes(
    compressStream(readableFrom(payloadChunks), codec, 3),
  );
  const viaTransform = await readAllBytes(
    readableFrom(payloadChunks).pipeThrough(compressTransform(codec, 3)),
  );
  assert.deepEqual(viaStream, viaTransform, `${codec} transform == stream`);

  const partitionA = await readAllBytes(
    compressStream(readableFrom(payloadChunks), codec, 3, { chunkSize: 4096 }),
  );
  const partitionB = await readAllBytes(
    compressStream(readableFrom([payload]), codec, 3, { chunkSize: 4096 }),
  );
  assert.deepEqual(partitionA, partitionB, `${codec} push-partition invariant`);

  // one-shot decompress accepts bytes produced by the streaming encoder
  // (multi-member bzip2 and multi-frame zstd included).
  assert.deepEqual(decompress(viaStream, codec, undefined), payload, `${codec} one-shot decode`);
  assert.deepEqual(decompress(partitionA, codec, undefined), payload, `${codec} one-shot decode (multi-part)`);

  // Streaming decode accepts both streaming-encoder bytes and one-shot bytes.
  const plainStreamed = await readAllBytes(
    readableFrom([partitionA.slice(0, 5), partitionA.slice(5)]).pipeThrough(
      decompressTransform(codec, payload.length),
    ),
  );
  assert.deepEqual(plainStreamed, payload, `${codec} stream decompress`);

  const oneShot = compress(payload, codec, 3);
  const plainOneShot = await readAllBytes(
    decompressStream(readableFrom([oneShot.slice(0, 7), oneShot.slice(7)]), codec, payload.length),
  );
  assert.deepEqual(plainOneShot, payload, `${codec} decompress one-shot bytes`);

  await assert.rejects(async () => {
    await readAllBytes(
      readableFrom([viaStream]).pipeThrough(
        decompressTransform(codec, payload.length + 1),
      ),
    );
  }, `${codec} expectedSize mismatch must reject`);
}

// 2. Single-stream encoders are byte-identical to the one-shot encoder
// regardless of chunk partitioning (documented engine contract).
for (const codec of ["gzip", "lzfse"]) {
  const expected = compress(payload, codec, 3);
  const streamed = await readAllBytes(
    compressStream(readableFrom(payloadChunks), codec, 3),
  );
  assert.deepEqual(streamed, expected, `${codec} streamed bytes match one-shot`);
  const level9 = await readAllBytes(
    compressStream(readableFrom([payload]), codec, 9),
  );
  assert.deepEqual(level9, compress(payload, codec, 9), `${codec} level 9 matches one-shot`);
}

// 3. Direct incremental state API: push() emits output before finish(),
// push(chunk, true) flushes and marks the state finished.
for (const codec of incrementalCodecs) {
  const length = codec === "lzfse" ? 1_100_000 : 400_000;
  const input = makePayload(length, 11);
  const enc = new StreamEncoder(codec, 3);
  const first = enc.push(input.slice(0, length - 1000), false);
  assert.ok(first.byteLength > 0, `${codec} StreamEncoder emits before finish`);
  const tail = enc.push(input.slice(length - 1000), true);
  const compressed = concatBytes([first, tail]);
  assert.throws(() => enc.push(new Uint8Array([1]), false), /finished/);
  assert.throws(() => enc.finish(), /finished/);
  enc.free();

  assert.deepEqual(decompress(compressed, codec, undefined), input, `${codec} StreamEncoder decode`);

  const dec = new StreamDecoder(codec, input.length);
  const part = Math.max(1, Math.floor(compressed.length / 2));
  const d1 = dec.push(compressed.slice(0, part), false);
  const d2 = dec.push(compressed.slice(part), true);
  const plain = concatBytes([d1, d2]);
  assert.deepEqual(plain, input, `${codec} StreamDecoder decode`);
  assert.throws(() => dec.finish(), /finished/);
  dec.free();
}

// Truncated incremental decode errors at finish, and unknown codecs are
// rejected with the available list.
{
  const truncated = compress(payload, "gzip", 3).slice(0, 12);
  const dec = new StreamDecoder("gzip");
  dec.push(truncated, false);
  assert.throws(() => dec.finish(), /end of gzip header|DEFLATE|trailer|truncated/i);
  dec.free();
  assert.throws(() => new StreamEncoder("lzma"), /no incremental streaming encoder/);
  assert.throws(() => new StreamDecoder("lz4"), /no incremental streaming decoder/);
}

// 4. Progressive output through the Web Streams transforms: output chunks
// arrive while the input stream is still open (flush/finish has not run).
// Note: TransformStream backpressure keeps writer.write() pending once the
// readable queue holds a chunk, so the first read must run concurrently
// with the first write.
const firstChunkBeforeClose = async (transform, input) => {
  const writer = transform.writable.getWriter();
  const reader = transform.readable.getReader();
  const writing = writer.write(input);
  const first = await withTimeout(
    Promise.race([
      reader.read(),
      writing.then(() => {
        throw new Error("transform emitted no output before close");
      }),
    ]),
    10000,
    "timed out waiting for progressive encoder output",
  );
  assert.equal(first.done, false, "expected progressive output before close");
  assert.ok(first.value.byteLength > 0, "expected non-empty progressive output");
  const chunks = [first.value];
  const consuming = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  })();
  await writing;
  await writer.close();
  await consuming;
  return concatBytes(chunks);
};

for (const codec of incrementalCodecs) {
  const length = codec === "lzfse" ? 1_100_000 : 400_000;
  const input = makePayload(length, 23);
  const compressed = await firstChunkBeforeClose(compressTransform(codec, 3), input);
  assert.deepEqual(decompress(compressed, codec, undefined), input, `${codec} progressive encode`);
}

const readProgressively = async (transform, compressed, expectedLength) => {
  const writer = transform.writable.getWriter();
  const reader = transform.readable.getReader();
  const chunks = [];
  let offset = 0;
  let first = null;
  while (offset < compressed.byteLength) {
    const end = Math.min(offset + 16384, compressed.byteLength);
    const slice = compressed.slice(offset, end);
    offset = end;
    const writePromise = writer.write(slice);
    const race = await Promise.race([
      reader.read().then((result) => ({ result })),
      new Promise((resolve) => setTimeout(() => resolve(null), 0)),
    ]);
    if (race) {
      first = race.result;
      await writePromise;
      break;
    }
    await writePromise;
  }
  assert.ok(
    first && !first.done && first.value.byteLength > 0,
    "expected progressive decode output before finish",
  );
  chunks.push(first.value);
  const consuming = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  })();
  while (offset < compressed.byteLength) {
    const end = Math.min(offset + 16384, compressed.byteLength);
    await writer.write(compressed.slice(offset, end));
    offset = end;
  }
  await writer.close();
  await consuming;
  const plain = concatBytes(chunks);
  assert.equal(plain.byteLength, expectedLength);
  return plain;
};

for (const codec of incrementalCodecs) {
  const length = codec === "lzfse" ? 1_100_000 : 400_000;
  const input = makePayload(length, 31);
  const compressed = await readAllBytes(
    compressStream(readableFrom([input]), codec, 3, { chunkSize: 64 * 1024 }),
  );
  const plain = await readProgressively(
    decompressTransform(codec, input.length),
    compressed,
    input.length,
  );
  assert.deepEqual(plain, input, `${codec} progressive decode`);
}

// 5. Large-stream roundtrip: many input chunks, multiple output chunks,
// bounded per-chunk transform output.
for (const codec of incrementalCodecs) {
  const length = codec === "bzip2" ? 1_048_576 : 4 * 1024 * 1024;
  const input = makePayload(length, 41);
  const chunkSize = 64 * 1024;
  const chunks = [];
  for (let offset = 0; offset < input.byteLength; offset += chunkSize) {
    chunks.push(input.slice(offset, Math.min(offset + chunkSize, input.byteLength)));
  }
  const compressedChunks = await readAllChunks(
    compressStream(readableFrom(chunks), codec, 3),
  );
  assert.ok(compressedChunks.length > 1, `${codec} large stream emitted multiple chunks`);
  const compressed = concatBytes(compressedChunks);
  // Split the compressed stream into many small pieces (at least ~16) so
  // the decoder is exercised incrementally regardless of compressibility.
  const pieceSize = Math.max(1, Math.min(16 * 1024, Math.floor(compressed.byteLength / 16)));
  const compressedPieces = [];
  for (let offset = 0; offset < compressed.byteLength; offset += pieceSize) {
    compressedPieces.push(compressed.slice(offset, Math.min(offset + pieceSize, compressed.byteLength)));
  }
  const plainChunks = await readAllChunks(
    decompressStream(readableFrom(compressedPieces), codec, input.length),
  );
  assert.ok(plainChunks.length > 1, `${codec} large decode emitted multiple chunks`);
  assert.deepEqual(concatBytes(plainChunks), input, `${codec} large stream roundtrip`);
}

// 6. Backpressure: when the readable side is not consumed, write() stays
// pending instead of buffering the whole stream, and reading resumes it.
{
  const transform = compressTransform("zstd", 3, { chunkSize: 64 * 1024 });
  const writer = transform.writable.getWriter();
  const reader = transform.readable.getReader();
  const block = makePayload(256 * 1024, 5);
  const firstWrite = writer.write(block);
  let secondWriteResolved = false;
  const secondWrite = writer.write(block).then(() => {
    secondWriteResolved = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(secondWriteResolved, false, "write() must pause while readable is backpressured");
  const firstRead = await withTimeout(
    reader.read(),
    10000,
    "read() did not return the queued chunk",
  );
  assert.equal(firstRead.done, false);
  assert.ok(firstRead.value.byteLength > 0);
  const consuming = (async () => {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  })();
  await firstWrite;
  await secondWrite;
  await writer.close();
  await consuming;
  assert.equal(secondWriteResolved, true);
  reader.releaseLock();
  writer.releaseLock();
}

// 7. Buffered fallback for codecs without incremental engine state: correct
// roundtrip, single chunk emitted at flush, and the documented maxBytes cap.
for (const codec of ["lzma", "xz", "lz4", "brotli", "snappy", "zlib", "lzma-alone", "lzip"]) {
  const expected = compress(payload, codec, 3);
  const streamed = await readAllBytes(
    compressStream(readableFrom(payloadChunks), codec, 3),
  );
  assert.deepEqual(streamed, expected, `${codec} buffered fallback byte parity`);
  const plain = await readAllBytes(
    decompressStream(readableFrom([expected.slice(0, 5), expected.slice(5)]), codec, payload.length),
  );
  assert.deepEqual(plain, payload, `${codec} buffered fallback decompress`);
  const bufferedChunks = await readAllChunks(
    compressStream(readableFrom(payloadChunks), codec, 3),
  );
  assert.equal(bufferedChunks.length, 1, `${codec} buffered fallback emits one chunk`);
}

{
  const big = makePayload(8192, 3);
  await assert.rejects(async () => {
    await readAllBytes(
      compressStream(readableFrom([big]), "lzma", 3, { maxBytes: 1024 }),
    );
  }, /maxBytes/);
  const allowed = await readAllBytes(
    compressStream(readableFrom([big]), "lzma", 3, { maxBytes: 16384 }),
  );
  assert.deepEqual(allowed, compress(big, "lzma", 3));
  const unlimited = await readAllBytes(
    compressStream(readableFrom([big]), "lzma", 3, { maxBytes: Infinity }),
  );
  assert.deepEqual(unlimited, compress(big, "lzma", 3));
  await assert.rejects(async () => {
    await readAllBytes(
      compressStream(readableFrom([big]), "lzma", 3, { maxBytes: -1 }),
    );
  }, /maxBytes/);
}

// 8. Archive streams are documented buffered boundaries: correct behavior,
// byte parity for create, and maxBytes limits reject oversized archives.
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

await assert.rejects(async () => {
  await readAllBytes(createArchiveStream({ "a.bin": entryBytes }, "zip", { maxBytes: 10 }));
}, /maxBytes/);
await assert.rejects(async () => {
  await readAllBytes(
    createArchiveStream({ "a.bin": readableFrom([entryBytes]) }, "zip", { maxBytes: 10 }),
  );
}, /maxBytes/);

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
await assert.rejects(async () => {
  await readAllObjects(
    extractArchiveStream(readableFrom([zipData]), "hello.zip", { maxBytes: 4 }),
  );
}, /maxBytes/);
await assert.rejects(async () => {
  await readAllObjects(
    extractRecursiveArchiveStream(readableFrom([zipData]), "hello.zip", { maxBytes: 4 }),
  );
}, /maxBytes/);

// extractRecursiveArchiveStream expands nested archives.
const innerZip = create_archive(
  { "inner.txt": new TextEncoder().encode("nested\n") },
  "zip",
);
const outerZip = create_archive(
  { "inner.zip": innerZip, "top.txt": new TextEncoder().encode("top\n") },
  "zip",
);
const recursive = await readAllObjects(
  extractRecursiveArchiveStream(readableFrom([outerZip]), "outer.zip"),
);
const recursiveMap = new Map(
  recursive.map((f) => [f.path, Buffer.from(f.content).toString()]),
);
assert.equal(recursiveMap.get("top.txt"), "top\n");
assert.equal(recursiveMap.get("inner.zip/inner.txt"), "nested\n");

// 9. Errors surface as stream errors rather than hanging.
await assert.rejects(async () => {
  await readAllBytes(streams.compress(readableFrom([payload]), "no-such-codec"));
});
await assert.rejects(async () => {
  await readAllBytes(streams.decompress(readableFrom([new Uint8Array([1, 2, 3])]), "zstd"));
});
await assert.rejects(async () => {
  await readAllBytes(
    readableFrom([new Uint8Array([1, 2, 3])]).pipeThrough(decompressTransform("gzip")),
  );
});

// 10. Determinism across two independent stream runs (Node-side parity check).
for (const codec of ["zstd", "gzip", "lzfse"]) {
  const first = await readAllBytes(compressStream(readableFrom(payloadChunks), codec, 3));
  const second = await readAllBytes(compressStream(readableFrom([payload]), codec, 3));
  assert.equal(hex(first), hex(second), `${codec} stream compression is deterministic`);
}

console.log(
  "streaming smoke ok: incremental codecs (5) + progressive/backpressure + large stream + buffered fallback caps + archives",
);
