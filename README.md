# omnizip-ts

TypeScript/JavaScript (WebAssembly) package for
[omnizip](https://github.com/omnizip/omnizip-rs): the full engine — core
codecs, archive formats, and recursive archive extraction — in a single
WebAssembly module with a single entry point,
`omnizip`. See [`npm/README.md`](npm/README.md) for the published package
docs.

## Development

```sh
cargo test --workspace
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
bash scripts/build-npm-package.sh   # builds ./pkg (the npm payload)
node tests/smoke.mjs
node tests/streaming.mjs
```

`bash scripts/build-npm-package.sh` is also the local build command for the
npm payload. Publishing goes through the `release.yml` workflow (npm OIDC
trusted publishing): `gh workflow run release.yml --ref main`.

## License

MIT OR Apache-2.0.
