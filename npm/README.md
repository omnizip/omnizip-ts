# omnizip (JavaScript / TypeScript)

WebAssembly bindings for [omnizip](https://github.com/omnizip/omnizip-rs) —
the core compression codecs and archive containers, Microsoft container
formats, and nested-archive extraction, backed by the pure-Rust engine. No
compile step at install: the package ships precompiled WebAssembly modules.

Three entry points:

- **`omnizip/core`** — the core omnizip engine:
  - `compress(data, codec="zstd", level?)` / `decompress(data, codec="zstd", expectedSize?)`
    for 22 codecs (zstd, xz/lzma, lzma-alone, lzip, bzip2, gzip,
    zlib/libdeflate, deflate, deflate64, lz4/lz4hc, snappy, ppmd7/ppmd8,
    zpaq, glza, fsst, ricepp, blosc, flac)
  - `Archive` from bytes: `.entries()`, `.names()`, `.read(index)`,
    `.read_by_name(name)`, `.extract()` (in-memory `{path, content}`),
    `.extract_safe()`
  - `create_archive({ name: Uint8Array, ... }, format)` for zip, tar, 7z,
    cpio, xar, iso, rpm, ole, tar.gz, tar.bz2, tar.xz
  - `detect_format(data)`, `list_codecs()`, `list_formats()`
- **`omnizip/cabriolet`** — Microsoft CAB (none / MSZIP / LZX / Quantum /
  LZSS), CHM, HLP (QuickHelp + WinHelp), LIT, KWAJ, SZDD, OAB, and
  InstallShield cabinet headers.
- **`omnizip/excavate`** — single-level and recursive nested-archive
  extraction.

Legacy `@omnizip/cabriolet` and `@omnizip/excavate` packages are superseded
by the unified `omnizip` package.

## Install

```sh
npm install omnizip
```

## Browser

Core codecs + archives:

```js
import init, {
  compress,
  decompress,
  Archive,
  create_archive,
  detect_format,
} from "omnizip/core";

await init();
const zst = compress(new TextEncoder().encode("hello"), "zstd", 3);
const plain = decompress(zst, "zstd");
const zip = create_archive({ "a.txt": new Uint8Array([97, 10]) }, "zip");
const arc = new Archive(zip);
for (const f of arc.extract()) console.log(f.path, f.content);
```

Cabriolet:

```js
import init, { Cabinet, detect } from "omnizip/cabriolet";

await init(); // fetches cabriolet_wasm_bg.wasm next to the module
assert(detect(bytes) === "cab");
const cab = new Cabinet(bytes);
for (const f of cab.files()) console.log(f.name, f.size);
const content = cab.extract(0);
```

```js
import init, { detect, extract } from "omnizip/excavate";

await init();
const files = extract(bytes, "hello.zip"); // WasmExtracted[]
for (const file of files) console.log(file.path, file.content);
```

## Node

Node's fetch does not serve package-relative paths, so read the wasm bytes
and pass them to `initSync`:

```js
import { initSync, Cabinet } from "omnizip/cabriolet";
import { readFileSync } from "node:fs";

initSync({
  module: readFileSync("node_modules/omnizip/cabriolet/cabriolet_wasm_bg.wasm"),
});
const cab = new Cabinet(readFileSync("example.cab"));
```

```js
import { initSync, detect, extract } from "omnizip/excavate";
import { readFileSync } from "node:fs";

initSync({
  module: readFileSync("node_modules/omnizip/excavate/excavate_wasm_bg.wasm"),
});
const files = extract(readFileSync("hello.zip"), "hello.zip");
```

## API

### `omnizip/cabriolet`

- `detect(bytes)` — format name (`cab`, `chm`, `hlp`, `lit`, `kwaj`, `szdd`,
  `oab`, `install_shield`) or `undefined`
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

### `omnizip/excavate`

- `detect(data)` — archive format of `data` (e.g. `"zip"`) or `undefined`
- `extract(data, sourceName)` — extract one level; nested archives stay raw
  leaf files
- `extract_recursive(data, sourceName)` — expand nested archives in place,
  under a path named after the archive

The async bootstrap is each submodule's default export
(`__wbg_init(module_or_path?)`); `initSync({ module })` installs preloaded
bytes or a `WebAssembly.Module` synchronously.

## License

MIT OR Apache-2.0.
