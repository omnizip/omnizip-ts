#!/usr/bin/env python3
"""Generate a CycloneDX 1.5 SBOM for the omnizip npm/WebAssembly package.

The npm package (name: omnizip, built into ``pkg/`` by
``scripts/build-npm-package.sh``) has no npm runtime dependencies; its
WebAssembly module embeds the Rust codec/archive engine compiled from the
workspace in ``Cargo.lock`` (the ``omnizip`` engine crate, wasm-bindgen and
their dependencies). If a generated ``pkg/package.json`` is present, its
name/version/dependencies are read; otherwise the version comes from
``Cargo.toml`` and the npm dependency set is empty.

Usage:
    python3 scripts/generate_sbom.py \
        --cargo-toml Cargo.toml --cargo-lock Cargo.lock \
        --output sbom/omnizip-ts.cdx.json --check sbom/omnizip-ts.cdx.json
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from validate_sbom import validate as validate_sbom  # noqa: E402

ROOT_CARGO_CRATE = "omnizip-wasm"
EXACT_SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$")


def timestamp() -> str:
    epoch = os.environ.get("SOURCE_DATE_EPOCH")
    if epoch:
        moment = datetime.datetime.fromtimestamp(int(epoch), datetime.timezone.utc)
    else:
        moment = datetime.datetime.now(datetime.timezone.utc)
    return moment.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_cargo_lock(text: str) -> list[dict[str, str]]:
    packages: list[dict[str, str]] = []
    current: dict[str, str] | None = None
    for line in text.splitlines():
        line = line.strip()
        if line == "[[package]]":
            if current:
                packages.append(current)
            current = {}
        elif current is not None and " = " in line:
            key, value = line.split(" = ", 1)
            if key in ("name", "version", "source", "checksum"):
                current[key] = value.strip('"')
    if current:
        packages.append(current)
    return packages


def cargo_workspace_version(cargo_toml: Path) -> str:
    if not cargo_toml.exists():
        raise SystemExit(f"missing {cargo_toml}")
    match = re.search(
        r'\[workspace\.package\][\s\S]*?version\s*=\s*"([^"]+)"',
        cargo_toml.read_text(encoding="utf-8"),
    )
    if not match:
        raise SystemExit(f"{cargo_toml} has no [workspace.package] version")
    return match.group(1)


def load_package(package_json: Path | None, cargo_version: str) -> dict:
    package = {"name": "omnizip", "version": cargo_version, "dependencies": {}}
    if package_json is not None and package_json.exists():
        data = json.loads(package_json.read_text(encoding="utf-8"))
        package["name"] = data.get("name") or package["name"]
        package["version"] = data.get("version") or package["version"]
        dependencies = dict(data.get("dependencies") or {})
        dependencies.update(data.get("optionalDependencies") or {})
        package["dependencies"] = dependencies
        if package["version"] != cargo_version:
            raise SystemExit(
                f"{package_json} version {package['version']} does not match "
                f"Cargo.toml workspace version {cargo_version}"
            )
    return package


def build_sbom(args: argparse.Namespace) -> dict:
    cargo_version = cargo_workspace_version(Path(args.cargo_toml))
    package_json = Path(args.package_json) if args.package_json else None
    package = load_package(package_json, cargo_version)
    root_name = package["name"]
    root_version = package["version"]
    root_purl = f"pkg:npm/{root_name}@{root_version}"

    components = []
    seen: set[str] = set()

    def add_component(component: dict) -> None:
        purl = component.get("purl")
        if not purl or purl == root_purl or purl in seen:
            return
        seen.add(purl)
        components.append(component)

    for name, spec in sorted(package["dependencies"].items()):
        version = spec if EXACT_SEMVER_RE.match(str(spec)) else None
        purl = f"pkg:npm/{name}@{version}" if version else f"pkg:npm/{name}"
        component = {
            "type": "library",
            "bom-ref": purl,
            "name": name,
            "purl": purl,
        }
        if version:
            component["version"] = version
        else:
            component["properties"] = [
                {"name": "omnizip:declared-requirement", "value": str(spec)}
            ]
        add_component(component)

    cargo_lock = Path(args.cargo_lock)
    if not cargo_lock.exists():
        raise SystemExit(f"missing {cargo_lock}")
    cargo_packages = parse_cargo_lock(cargo_lock.read_text(encoding="utf-8"))

    engine_version = None
    for pkg in sorted(
        cargo_packages, key=lambda p: (p.get("name", ""), p.get("version", ""))
    ):
        name, version = pkg.get("name"), pkg.get("version")
        if not name or not version or name == ROOT_CARGO_CRATE:
            continue
        if name == "omnizip":
            engine_version = version
        add_component(
            {
                "type": "library",
                "bom-ref": f"pkg:cargo/{name}@{version}",
                "name": name,
                "version": version,
                "purl": f"pkg:cargo/{name}@{version}",
            }
        )

    components.sort(
        key=lambda component: (
            component["name"],
            component.get("version", ""),
            component["purl"],
        )
    )
    seed = f"{root_name}@{root_version}:" + ",".join(
        component["bom-ref"] for component in components
    )
    serial = uuid.uuid5(uuid.NAMESPACE_URL, seed)

    properties = [
        {
            "name": "omnizip:sbom-scope",
            "value": "npm package runtime dependencies from package.json (none declared) + Rust/WebAssembly crates compiled into omnizip_wasm_bg.wasm from Cargo.lock",
        }
    ]
    if engine_version:
        properties.append(
            {
                "name": "omnizip:engine-crate",
                "value": f"pkg:cargo/omnizip@{engine_version}",
            }
        )

    return {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "serialNumber": f"urn:uuid:{serial}",
        "version": 1,
        "metadata": {
            "timestamp": timestamp(),
            "tools": [
                {
                    "vendor": "Omnizip",
                    "name": "scripts/generate_sbom.py",
                    "version": "1",
                }
            ],
            "component": {
                "type": "application",
                "bom-ref": root_purl,
                "name": root_name,
                "version": root_version,
                "purl": root_purl,
            },
            "properties": properties,
        },
        "components": components,
    }


def npm_dependency_names(package_json: Path | None, cargo_version: str) -> list[str]:
    package = load_package(package_json, cargo_version)
    return sorted(package["dependencies"])


def check_committed(
    path: Path,
    expected: dict,
    npm_deps: list[str],
    strict: bool,
) -> list[str]:
    errors: list[str] = []
    try:
        committed = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return [f"cannot read committed SBOM {path}: {exc}"]
    for error in validate_sbom(committed):
        errors.append(f"committed SBOM: {error}")
    if not isinstance(committed, dict):
        return errors
    want_root = expected["metadata"]["component"]
    got_root = (committed.get("metadata") or {}).get("component") or {}
    for key in ("name", "version", "purl", "bom-ref"):
        if got_root.get(key) != want_root.get(key):
            errors.append(
                f"committed root component {key} is {got_root.get(key)!r}, "
                f"expected {want_root.get(key)!r} (regenerate the SBOM)"
            )
    got_components = [c for c in committed.get("components", []) if isinstance(c, dict)]
    got_names = {c.get("name") for c in got_components}
    missing_deps = [name for name in npm_deps if name not in got_names]
    if missing_deps:
        errors.append(f"committed SBOM is missing npm dependencies: {missing_deps}")
    want_cargo = {c["purl"] for c in expected["components"] if c["purl"].startswith("pkg:cargo/")}
    got_cargo = {
        c.get("purl") for c in got_components if str(c.get("purl", "")).startswith("pkg:cargo/")
    }
    if want_cargo != got_cargo:
        missing = sorted(want_cargo - got_cargo)
        extra = sorted(got_cargo - want_cargo)
        if missing:
            errors.append(f"committed SBOM is missing Rust components: {missing[:10]}")
        if extra:
            errors.append(f"committed SBOM has stale Rust components: {extra[:10]}")
    if strict:
        want_purls = {c["purl"] for c in expected["components"]}
        got_purls = {c.get("purl") for c in got_components}
        if want_purls != got_purls:
            errors.append("committed SBOM component set differs from the generated inventory")
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cargo-toml", default="Cargo.toml")
    parser.add_argument("--cargo-lock", default="Cargo.lock")
    parser.add_argument(
        "--package-json",
        default="pkg/package.json",
        help="generated npm package manifest (optional; read when present)",
    )
    parser.add_argument("--output", default="sbom/omnizip-ts.cdx.json")
    parser.add_argument("--check", default=None)
    parser.add_argument("--strict-check", action="store_true")
    args = parser.parse_args(argv)

    sbom = build_sbom(args)
    errors = validate_sbom(sbom)
    if errors:
        for error in errors:
            print(f"generated SBOM invalid: {error}", file=sys.stderr)
        return 1

    if args.check:
        cargo_version = cargo_workspace_version(Path(args.cargo_toml))
        package_json = Path(args.package_json) if args.package_json else None
        npm_deps = npm_dependency_names(package_json, cargo_version)
        failures = check_committed(Path(args.check), sbom, npm_deps, args.strict_check)
        if failures:
            for failure in failures:
                print(f"check failed: {failure}", file=sys.stderr)
            return 1
        print(f"checked committed SBOM: {args.check}")

    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(sbom, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"wrote {out} ({len(sbom['components'])} components)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
