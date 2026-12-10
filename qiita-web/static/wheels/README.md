# Wheels for the Pyodide worker

Everything the worker installs beyond the Pyodide distribution, at pinned versions.
`PACKAGE_SETS` in `src/lib/pyodide/config.ts` says which analysis installs which.
The worker passes these URLs straight to `pyodide.loadPackage`, which installs a
wheel without resolving its requirements, so each set lists every requirement
itself, from the Pyodide distribution or from here.

| Wheel | Source |
|---|---|
| `cerberus`, `openpyxl`, `et_xmlfile`, `array_api_compat` | PyPI, pure Python (`pip download --no-deps --only-binary=:all: <name>==<version>`) |
| `metameq` | the local `fix/qiita-web-findings` branch of AmandaBirmingham/metameq (2026.3.1 plus its fixes), `uv build --wheel` in a checkout of it. `../metameq_flattened.yml` is that branch's standards flattened: `yaml.safe_dump(build_full_flat_config_dict(None, None, None, exclude_internals=True))`. Rebuild both together; back to PyPI once the fixes are released |
| `run_preflight` | kl-run-preflight, `uv build --wheel` in a checkout of it. Now the local `local/amplicon-spec-on-presubmit` branch at 2ee3a49: the amplicon spec (`feat/amplicon-spec`) rebased onto kl-run-preflight PR #6 (`feat/presubmit`, the identity readers and idx-keyed setters that `preflight_register.py` uses); `qiita-control-plane/pyproject.toml` pins `main` at f5c6c38, the merge of PR #6, so bump both together once the amplicon spec lands. `vite.config.ts` also reads the amplicon spec from this wheel at build time, so a build needs `python3` (3.11+) on the PATH |
| `scikit_bio`, `biom_format` | built for Pyodide 0.29 (Emscripten 4.0.9), test suites stripped; see the skbio-wasm build notes |

## Bumping a version

1. Download the new wheel here and delete the old one, then update its URL in `PACKAGE_SETS`.
2. Check its requirements are still covered:
   `unzip -p <wheel> '*.dist-info/METADATA' | grep ^Requires-Dist`.
   Each one must be in the set's `pyodide` list (a Pyodide package name) or be
   another wheel in the set.
3. Re-run the validation and PCoA in the browser: a missing requirement shows up
   as an `ImportError` from the worker.

The filenames carry the version, so a server can cache them as immutable.
