# Security assurance — omnizip npm/WebAssembly package

- **Disclosure and advisories**: see `SECURITY.md` and the central
  [security advisories and CVD runbook](https://github.com/omnizip/omnizip-rs/blob/main/docs/security-advisories.md).
  Published advisories for this repository:
  <https://github.com/omnizip/omnizip-ts/security/advisories>.
- **SBOM**: `sbom/omnizip-ts.cdx.json` is a CycloneDX 1.5 inventory of the
  `omnizip` npm package: the npm package root (`pkg:npm/omnizip@<version>`),
  npm runtime dependencies (the generated package.json declares none) and the
  Rust/WebAssembly components compiled into `omnizip_wasm_bg.wasm` from the
  tracked `Cargo.lock` (`omnizip` engine crate, wasm-bindgen, js-sys and
  their dependencies; the local `omnizip-wasm` binding crate is the package
  root itself and is not repeated). `scripts/generate_sbom.py` regenerates it
  and `scripts/validate_sbom.py` validates the CycloneDX 1.5 structure;
  `.github/workflows/sbom.yml` runs both, checks the committed root component
  and uploads the SBOM artifact on release tags, relevant pull requests and
  manual dispatch. `test.yml` also checks the committed SBOM against the
  built `pkg/package.json` after building the npm package.
- **Release provenance**: `release.yml` publishes `omnizip` to npm with Trusted
  Publishing (OIDC) and `npm publish --provenance`; npm records a SLSA v1
  provenance attestation in the registry metadata
  (`dist.attestations.url` / `https://registry.npmjs.org/-/npm/v1/attestations/omnizip@<version>`).
  `npm audit signatures` verifies registry signatures and provenance for an
  installed dependency tree. The cross-registry verifier
  `scripts/verify_release_provenance.py` in `omnizip-rs` checks the npm
  attestation bundle and `.github/workflows/verify-provenance.yml` runs it on
  demand.
- **OpenSSF Scorecard**: `.github/workflows/scorecard.yml` runs the OpenSSF
  Scorecard analysis on `main`, weekly and on branch-protection changes and
  uploads SARIF to GitHub code scanning; results appear at
  <https://scorecard.dev/viewer/?uri=github.com/omnizip/omnizip-ts> after the
  workflow first runs on `main`.
- **OSS-Fuzz**: the staged OSS-Fuzz project files for the shared Rust engine
  live in
  [`omnizip-rs/oss-fuzz`](https://github.com/omnizip/omnizip-rs/tree/main/oss-fuzz);
  OSS-Fuzz onboarding requires acceptance by the external `google/oss-fuzz`
  project and has not been submitted.

## Local verification

```bash
python3 scripts/generate_sbom.py --check sbom/omnizip-ts.cdx.json --output /tmp/omnizip-ts.cdx.json
python3 scripts/validate_sbom.py --min-components 1 sbom/omnizip-ts.cdx.json
```
