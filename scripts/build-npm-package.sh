#!/usr/bin/env bash
# Build the wasm-bindgen npm package (npm name: omnizip) into ./pkg.
#
# One entry point, `omnizip`: the whole engine — codecs, archive formats,
# and recursive archive extraction — in one WebAssembly module. (The crate builds a feature-trimmed subset of the
# Rust engine; see omnizip-wasm/Cargo.toml.)
#
# Used by .github/workflows/release.yml (npm trusted publishing) and for
# local builds of the npm payload:
#   bash scripts/build-npm-package.sh
set -euo pipefail
cd "$(dirname "$0")/.."

# Prefer a rustup toolchain that has the wasm32-unknown-unknown target.
# A system/Homebrew rustc may be first on PATH and cannot install rustup
# targets; wasm-pack shells out to `cargo`/`rustc` from PATH, so put the
# matching rustup toolchain bin directory first when one is available.
if [ -x "${HOME}/.cargo/bin/rustup" ]; then
  RUSTUP="${HOME}/.cargo/bin/rustup"
  for tc in $("$RUSTUP" toolchain list 2>/dev/null | awk '{print $1}'); do
    if "$RUSTUP" target list --installed --toolchain "$tc" 2>/dev/null | grep -qx wasm32-unknown-unknown; then
      tcbin="$(dirname "$("$RUSTUP" which --toolchain "$tc" cargo)")"
      export RUSTUP_TOOLCHAIN="$tc"
      export PATH="$tcbin:${HOME}/.cargo/bin:$PATH"
      break
    fi
  done
fi

if ! command -v wasm-pack >/dev/null 2>&1; then
  echo "error: wasm-pack not found; install with: cargo install wasm-pack" >&2
  exit 1
fi

PROFILE="${OMNIZIP_WASM_PROFILE:-full}"
if [ "$PROFILE" = "minimal" ]; then
  OUT_DIR="pkg-minimal"
  WASM_PACK_EXTRA=(--no-default-features --features minimal)
else
  OUT_DIR="pkg"
  WASM_PACK_EXTRA=()
fi
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

if [ "${#WASM_PACK_EXTRA[@]}" -gt 0 ]; then
  wasm-pack build omnizip-wasm --target web --out-dir "../$OUT_DIR" --release --no-pack -- "${WASM_PACK_EXTRA[@]}"
else
  wasm-pack build omnizip-wasm --target web --out-dir "../$OUT_DIR" --release --no-pack
fi

# wasm-pack drops a `*`-rule .gitignore in the output dir; npm treats it
# as an ignore list and would ship an empty package. Remove it.
rm -f "$OUT_DIR/.gitignore"

cp npm/index.js npm/index.d.ts npm/README.md "$OUT_DIR/"
cp LICENSE-MIT LICENSE-APACHE "$OUT_DIR/"

node - <<'NODE'
const fs = require("fs");
const version = fs
  .readFileSync("Cargo.toml", "utf8")
  .match(/\[workspace\.package\][\s\S]*?version = "([^"]+)"/)[1];
const engineVersion = fs
  .readFileSync("omnizip-wasm/Cargo.toml", "utf8")
  .match(/^omnizip\s*=\s*\{\s*version\s*=\s*"([^"]+)"/m)[1];
const pkg = {
  name: "omnizip",
  version,
  engineVersion,
  description:
    "Omnizip — codecs, archive formats (including zip/tar/7z/rar/iso/xar/rpm/ole, CAB/CHM/HLP/LIT/KWAJ/SZDD/OAB/InstallShield), and recursive archive extraction, compiled to WebAssembly",
  license: "MIT OR Apache-2.0",
  repository: { type: "git", url: "https://github.com/omnizip/omnizip-ts" },
  homepage: "https://github.com/omnizip/omnizip-ts",
  keywords: [
    "compression",
    "archive",
    "zip",
    "zstd",
    "cab",
    "chm",
    "installshield",
    "extraction",
    "wasm",
    "rust",
  ],
  type: "module",
  module: "index.js",
  types: "index.d.ts",
  exports: {
    ".": { types: "./index.d.ts", default: "./index.js" },
    "./package.json": "./package.json",
  },
  files: [
    "index.js",
    "index.d.ts",
    "omnizip_wasm.js",
    "omnizip_wasm.d.ts",
    "omnizip_wasm_bg.wasm",
    "omnizip_wasm_bg.wasm.d.ts",
    "README.md",
    "LICENSE-MIT",
    "LICENSE-APACHE",
  ],
};
const outDir = process.env.OMNIZIP_WASM_PROFILE === "minimal" ? "pkg-minimal" : "pkg";
if (outDir === "pkg-minimal") pkg.name = "omnizip-minimal";
fs.writeFileSync(`${outDir}/package.json`, JSON.stringify(pkg, null, 2) + "\n");
NODE
