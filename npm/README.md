# omnizip (JavaScript / TypeScript)

WebAssembly bindings for [omnizip](https://github.com/omnizip/omnizip-rs) —
compression codecs, archive formats, and recursive archive extraction, backed
by the pure-Rust engine. No compile step
at install: the package ships a precompiled WebAssembly module.

One package, one entry point: `omnizip`.

- **Codecs** — `compress(data, codec="zstd", level?)` /
  `decompress(data, codec="zstd", expectedSize?)` for 24 codecs (zstd, brotli,
  xz/lzma, lzma-alone, lzip, bzip2, gzip, zlib/libdeflate, deflate,
  deflate64, lz4/lz4hc, lzfse, snappy, ppmd7/ppmd8, zpaq, glza, fsst,
  ricepp, blosc, flac)
- **Archives** — `Archive` from bytes (`.entries()`, `.names()`,
  `.read(index)`, `.read_by_name(name)`, `.extract()`, `.extract_safe()`),
  `create_archive({ name: Uint8Array, ... }, format)` for zip, tar, 7z,
  cpio, xar, iso, rpm, ole, tar.gz, tar.bz2, tar.xz, and
  `detect_format(data)`, `list_codecs()`, `list_formats()`
- **Archive formats** — `Cabinet`, `Chm`, `Lit`, `Hlp`,
  `InstallShieldHeader`, `kwaj_*`, `szdd_*`, `oab_*` for CAB (none / MSZIP /
  LZX / Quantum / LZSS), CHM, HLP, LIT, KWAJ, SZDD, OAB and InstallShield
  cabinets, alongside the archive container classes and `detect_format(data)`
- **Recursive archive extraction** — `extraction.detect(data)`,
  `extraction.extract(data, name)` and `extraction.extractRecursive(data, name)` over
  zip/tar/gzip/xz/cpio/rpm/xar/OLE/CAB/7z
- **Streaming** — `streams.*` Web Streams adapters for codecs and
  archives (`compress`, `decompress`, `compressTransform`,
  `decompressTransform`, `createArchive`, `extractArchive`,
  `extractRecursiveArchive`), backed by incremental `StreamEncoder` /
  `StreamDecoder` state for gzip, deflate, zstd, bzip2 and lzfse

Legacy `@omnizip/cabriolet` and `@omnizip/excavate` packages are superseded
by the unified `omnizip` package.

## Install

```sh
npm install omnizip
```

## Browser

```js
import init, {
  compress,
  decompress,
  Archive,
  create_archive,
  detect_format,
  Cabinet,
  extraction,
} from "omnizip";

await init();
const zst = compress(new TextEncoder().encode("hello"), "zstd", 3);
const plain = decompress(zst, "zstd");
const zip = create_archive({ "a.txt": new Uint8Array([97, 10]) }, "zip");
const arc = new Archive(zip);
for (const f of arc.extract()) console.log(f.path, f.content);

assert(detect_format(cabBytes) === "cab");
const cab = new Cabinet(cabBytes);
for (const f of cab.files()) console.log(f.name, f.size);
const content = cab.extract(0);

const files = extraction.extractRecursive(nestedBytes, "fonts.zip");
for (const file of files) console.log(file.path, file.content);
```

## Node

Node's fetch does not serve package-relative paths, so read the wasm bytes
and pass them to `initSync`:

```js
import { initSync, Cabinet, extraction } from "omnizip";
import { readFileSync } from "node:fs";

initSync({
  module: readFileSync("node_modules/omnizip/omnizip_wasm_bg.wasm"),
});
const cab = new Cabinet(readFileSync("example.cab"));
const files = extraction.extractRecursive(readFileSync("nested.zip"), "nested.zip");
```


## Streaming (Web Streams)

`streams` (also exported as named functions) adapts codecs and archives
to `ReadableStream` / `TransformStream`:

```js
await init(); // Node: call initSync({ module: ... }) first

const compressed = await fetch("input.bin")
  .then((response) => response.body)
  .then((body) => streams.compress(body, "zstd", 3));
const plain = new Uint8Array(await new Response(compressed).arrayBuffer());

// TransformStream form for pipeThrough
const piped = response.body.pipeThrough(streams.compressTransform("zstd", 3));

// Archive from byte, ReadableStream or async-iterable entries
const archiveStream = streams.createArchive(
  { "a.txt": someReadableStream, "b.txt": new Uint8Array([98]) },
  "zip",
);

// Extract one level or recursively into a stream of { path, content }
for await (const file of streams.extractArchive(request.body, "a.zip")) {
  console.log(file.path, file.content.byteLength);
}
// streams.extractRecursiveArchive(readable, sourceName)
```

Exports: `streams.compress`, `streams.decompress`,
`streams.compressTransform`, `streams.decompressTransform`,
`streams.createArchive`, `streams.extractArchive`,
`streams.extractRecursiveArchive` (named exports: `compressStream`,
`decompressStream`, `compressTransform`, `decompressTransform`,
`createArchiveStream`, `extractArchiveStream`,
`extractRecursiveArchiveStream`).

### Incremental codec state

`compressTransform` and `decompressTransform` use the wasm module's
incremental push/finish state for codecs whose engine has genuinely
chunk-in/chunk-out encoders and decoders:

| Codec | Stream format | Notes |
|---|---|---|
| `gzip` | one RFC 1952 member | byte-identical to one-shot `compress`; bounded 32 KiB inflate window |
| `deflate` | one raw RFC 1951 stream | dynamic-Huffman streaming encoder; decode verifies completeness |
| `zstd` | concatenated frames | one frame per `chunkSize` plaintext bytes (default 256 KiB); decoder retains a bounded back-reference window (default cap 8 MiB) |
| `bzip2` | concatenated `.bz2` members | one member per `chunkSize` plaintext bytes (default 256 KiB); multi-member aware decode |
| `lzfse` | one LZFSE stream | byte-identical to one-shot `compress`; 1 MiB encode chunks, bounded 256 KiB history |

Each input chunk is fed to the wasm state and whatever compressed or
decoded bytes are ready are enqueued immediately; `finish()` (transform
flush) emits the tail. Memory is bounded by the codec's window plus one
`chunkSize` block rather than the stream length, and `TransformStream`
backpressure pauses the writer while the readable queue is full.
`compressStream`/`decompressStream` output from the `zstd` and `bzip2`
encoders is multi-frame/multi-member and decodes with both the streaming
decoder and the one-shot `decompress()`; `gzip` and `lzfse` streamed bytes
match one-shot `compress()`.

The same states are exported directly (additive API) for custom
plumbing:

```js
import { StreamEncoder, StreamDecoder, streaming_encoder_codecs } from "omnizip";
const enc = new StreamEncoder("zstd", 3); // optional chunkSize third argument
const a = enc.push(chunk1); // compressed bytes ready so far (may be empty)
const tail = enc.push(chunk2, true); // feed + finish, returns remaining bytes
enc.free(); // or call enc.finish()

const dec = new StreamDecoder("zstd", expectedSize); // expectedSize optional
const b = dec.push(compressedChunk, true);
dec.free();
```

`streaming_encoder_codecs()` / `streaming_decoder_codecs()` report the
codecs with incremental state (`bzip2`, `deflate`, `gzip`, `lzfse`, `zstd`).
The encoder accepts `{ chunkSize }` to override the 256 KiB chunk size for
`zstd` / `bzip2`.

### Buffered fallback (codecs without incremental state)

Codecs without incremental engine state — `lzma`, `xz`, `lzma-alone`,
`lzip`, `lz4`/`lz4hc`, `brotli`, `snappy`, `deflate64`,
`zlib`/`libdeflate`, `ppmd7`/`ppmd8`, `zpaq`, `glza`, `fsst`, `ricepp`,
`blosc`, `flac` — stay on the one-shot wasm path: the transform collects
the whole input in memory, calls `compress`/`decompress`, and emits the
result as a single chunk. They provide Web Streams piping/backpressure
semantics only, not incremental codec state or lower peak memory. The
collected input is capped by `{ maxBytes }` (default 256 MiB; pass
`{ maxBytes: Infinity }` to disable), so oversized inputs fail fast with
a `RangeError` instead of growing without bound.

### Archive streams (buffered boundary)

`createArchiveStream`, `extractArchiveStream` and
`extractRecursiveArchiveStream` cross the one-shot wasm archive/
extraction boundary: `createArchiveStream` buffers every entry source in
memory before calling `create_archive` (emitting the archive as one
chunk), and the extract streams buffer the whole archive before
materialising the extracted files (recursive extraction includes all
nested files). They are streaming *interfaces* over buffered operations,
not reduced-peak-memory implementations. Both accept `{ maxBytes }`
(default 256 MiB; `Infinity` disables), capping the total buffered input
and rejecting larger inputs with a `RangeError`.

## Web Workers

Run `init()` and the wasm calls inside a module worker to keep the main
thread responsive, and transfer the input/output `ArrayBuffer`s. Each
worker gets its own wasm module instance (no shared memory across
workers):

```js
// worker.js
import init, { compress, decompress } from "omnizip";

const ready = init();
self.onmessage = async ({ data: { id, buffer, codec = "zstd", level = 3 } }) => {
  try {
    await ready;
    const input = new Uint8Array(buffer);
    const compressed = compress(input, codec, level);
    const plain = decompress(compressed, codec);
    const ok = plain.length === input.length && plain.every((b, i) => b === input[i]);
    const out = new Uint8Array(compressed);
    self.postMessage({ id, ok, compressed: out }, [out.buffer]);
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error) });
  }
};
```

```js
// main thread
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
const reply = await new Promise((resolve) => {
  worker.onmessage = (event) => resolve(event.data);
  worker.postMessage({ id: 1, buffer: inputBuffer }, [inputBuffer]);
});
```

A runnable version of the worker lives in `tests/worker-example.mjs` in
the repository and is exercised by the browser smoke test. In the
published package import from `"omnizip"`; the repository test imports
`../pkg/index.js`.

## Browser and Node parity

- The same WebAssembly module runs in both: CI compares compressed codec
  bytes and archive bytes between Node 24 and headless Chromium, and
  exercises the stream and Web Worker paths in both. This is the tested
  parity set; Firefox and Safari are not part of CI yet.
- Browsers use the default async `init()` (fetching the wasm beside the
  JS module); Node uses `initSync({ module })` with the wasm bytes (or a
  fetchable URL). Both expose Web Streams (`ReadableStream`,
  `TransformStream`) in Node 18+ and modern browsers; the streaming
  wrappers use only Web Streams globals.
- Feature set is identical between runtimes because the wasm module is
  the same; host-only conveniences are not part of the JS package. The
  default artifact ships no threaded/SIMD build; use separate workers for
  parallel work. Bundle-size and startup budgets are tracked separately
  in #31.

## API

### Archive format classes and helpers

`detect_format(bytes)` returns the format name (`cab`, `chm`, `hlp`, `lit`,
`kwaj`, `szdd`, `oab`, `install_shield` and the container/codec names) or
`undefined`.

- `new Cabinet(bytes)`, `Cabinet.search(bytes)`, `folders()`, `files()`,
  `extract(index)`, `extract_by_name(name)`, `append(other)`, `prepend(other)`
- `new Chm(bytes)`, `files()`, `system_files()`, `extract(name)`, `extract_all()`
- `new Lit(bytes)`, `files(useManifest)`, `sections()`, `extract(name)`, `section_data(id)`
- `new Hlp(bytes)`, `format_name()`, `files()`, `extract(name)`, `extract_all()`,
  `topic_count()`, `topic_text(index)`
- `new InstallShieldHeader(bytes)`, `major_version()`, `directories()`,
  `components()`, `file_groups()`, `files()`, `total_size()`
- `kwaj_compression`, `kwaj_extract`, `szdd_format`, `szdd_extract`,
  `oab_decompress_full`, `oab_decompress_incremental`

### Recursive archive extraction

- `extraction.detect(data)` — archive format of `data` (e.g. `"zip"`) or `undefined`
- `extraction.extract(data, sourceName)` — extract one level; nested archives stay
  raw leaf files
- `extraction.extractRecursive(data, sourceName)` — expand nested archives in
  place, under a path named after the archive

The async bootstrap is the module's default export
(`__wbg_init(module_or_path?)`); `initSync({ module })` installs preloaded
bytes or a `WebAssembly.Module` synchronously.

## Versioning

Omnizip uses [Semantic Versioning](https://semver.org/) per package. The
1.0.0 release is a lockstep release train: the Rust engine (`omnizip`),
Python, TypeScript and Ruby packages all publish `1.0.0` on engine `1.0.0`.

After 1.0.0, engine changes bump the engine version and every runtime
package that bundles the same engine. A runtime-only iteration bumps that
binding's patch version independently — for example the npm package `1.0.1`
still bundling engine `1.0.0`. The exact engine version is in
`package.json` (`engineVersion`) and reported at runtime by
`engineVersion()`; the package version is the binding's own SemVer. Runtime
iteration numbers are never encoded in the package version: hyphenated
`{engine}-{runtime}` versions are SemVer pre-releases and four-part versions
such as `1.0.0.1` are not SemVer.

## License

MIT OR Apache-2.0.
