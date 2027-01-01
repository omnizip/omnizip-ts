#!/usr/bin/env bash
# Build the feature-trimmed minimal npm payload into ./pkg-minimal.
# Keeps common codecs and all archive formats, omitting the large optional
# codec families (brotli, blosc, flac, fsst, glza, ppmd, ricepp, zpaq).
set -euo pipefail
export OMNIZIP_WASM_PROFILE=minimal
bash "$(dirname "$0")/build-npm-package.sh"
