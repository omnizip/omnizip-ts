#!/usr/bin/env bash
# Build the wasm-bindgen npm package (npm name: omnizip) into ./pkg.
#
# The package exposes two subpath entry points:
#   omnizip/cabriolet  — Microsoft CAB/CHM/HLP/LIT/KWAJ/SZDD/OAB/InstallShield
#   omnizip/excavate   — nested-archive extraction
#
# Used by .github/workflows/npm.yml and for the one-time local bootstrap
# publish (npm trusted publishing cannot create a package that does not
# exist yet):
#   bash scripts/build-npm-package.sh
#   (cd pkg && npm publish --access public)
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

rm -rf pkg
mkdir -p pkg/cabriolet pkg/excavate pkg/core

wasm-pack build cabriolet-wasm --target web --out-dir ../pkg/cabriolet --release --no-pack
wasm-pack build excavate-wasm --target web --out-dir ../pkg/excavate --release --no-pack
wasm-pack build core-wasm --target web --out-dir ../pkg/core --release --no-pack

# wasm-pack drops a `*`-rule .gitignore in each output dir; npm treats it
# as an ignore list and would ship an empty package. Remove it.
rm -f pkg/cabriolet/.gitignore pkg/excavate/.gitignore pkg/core/.gitignore

cp npm/index.js npm/index.d.ts npm/README.md pkg/
cp LICENSE-MIT LICENSE-APACHE pkg/

node - <<'NODE'
const fs = require("fs");
const version = fs
  .readFileSync("Cargo.toml", "utf8")
  .match(/\[workspace\.package\][\s\S]*?version = "([^"]+)"/)[1];
const pkg = {
  name: "omnizip",
  version,
  description:
    "Omnizip — Microsoft container formats (CAB/CHM/HLP/LIT/InstallShield) and nested-archive extraction, compiled to WebAssembly",
  license: "MIT OR Apache-2.0",
  repository: { type: "git", url: "https://github.com/omnizip/omnizip-ts" },
  homepage: "https://github.com/omnizip/omnizip-ts",
  keywords: [
    "cab",
    "chm",
    "hlp",
    "lit",
    "installshield",
    "archive",
    "extraction",
    "zip",
    "tar",
    "compression",
    "wasm",
    "rust",
  ],
  type: "module",
  module: "index.js",
  types: "index.d.ts",
  exports: {
    ".": { types: "./index.d.ts", default: "./index.js" },
    "./cabriolet": {
      types: "./cabriolet/cabriolet_wasm.d.ts",
      default: "./cabriolet/cabriolet_wasm.js",
    },
    "./excavate": {
      types: "./excavate/excavate_wasm.d.ts",
      default: "./excavate/excavate_wasm.js",
    },
    "./core": {
      types: "./core/omnizip_core_wasm.d.ts",
      default: "./core/omnizip_core_wasm.js",
    },
    "./package.json": "./package.json",
  },
  files: [
    "index.js",
    "index.d.ts",
    "cabriolet",
    "excavate",
    "core",
    "README.md",
    "LICENSE-MIT",
    "LICENSE-APACHE",
  ],
};
fs.writeFileSync("pkg/package.json", JSON.stringify(pkg, null, 2) + "\n");
NODE
