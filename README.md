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

## Versioning

Omnizip uses [Semantic Versioning](https://semver.org/) per package. The
1.0.0 release is a lockstep release train: the Rust engine (`omnizip`),
Python, TypeScript and Ruby packages all publish `1.0.0` on engine `1.0.0`.

After 1.0.0, engine changes bump the engine version and every runtime
package that bundles the same engine. A runtime-only iteration bumps that
binding's patch version independently — for example the TypeScript package
`1.0.1` still bundling engine `1.0.0`. The exact engine version is in the
generated package metadata (`engineVersion`) and reported at runtime by
`engineVersion()`; the package version is the binding's own SemVer.
Runtime iteration numbers are never encoded in the package version:
hyphenated `{engine}-{runtime}` versions are SemVer pre-releases and
four-part versions such as `1.0.0.1` are not SemVer.

## License

MIT OR Apache-2.0.
