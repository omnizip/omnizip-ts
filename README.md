# omnizip-ts

TypeScript/JavaScript (WebAssembly) package for [omnizip](https://github.com/omnizip/omnizip-rs):
core codecs and archive containers (`omnizip/core`), Microsoft container
formats (`omnizip/cabriolet`), and nested-archive extraction
(`omnizip/excavate`). See [`npm/README.md`](npm/README.md) for the published
package docs.

## Development

```sh
cargo test --workspace
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
bash scripts/build-npm-package.sh   # builds ./pkg (the npm payload)
node tests/smoke.mjs
```

`bash scripts/build-npm-package.sh` is also the local bootstrap command for
the first npm publish (`cd pkg && npm publish --access public`).

## License

MIT OR Apache-2.0.
