# omnizip (JavaScript / TypeScript)

WebAssembly bindings for [omnizip](https://github.com/omnizip/omnizip-rs) —
compression codecs, archive formats, and recursive archive extraction, backed
by the pure-Rust engine. No compile step
at install: the package ships a precompiled WebAssembly module.

One package, one entry point: `omnizip`.

- **Codecs** — `compress(data, codec="zstd", level?)` /
  `decompress(data, codec="zstd", expectedSize?)` for 22 codecs (zstd,
  xz/lzma, lzma-alone, lzip, bzip2, gzip, zlib/libdeflate, deflate,
  deflate64, lz4/lz4hc, snappy, ppmd7/ppmd8, zpaq, glza, fsst, ricepp,
  blosc, flac)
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

## License

MIT OR Apache-2.0.
