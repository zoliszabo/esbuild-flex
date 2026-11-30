# Testing esbuild compatibility

Use Node's built-in `node:test` runner and `node:assert/strict`. This CommonJS
package needs real builds and subprocesses, rather than a browser environment or
module mocks. TypeScript 5.9 is a development dependency for declaration checks.

Run the regular suite with:

```sh
npm ci
npm test
```

The suite runs offline after dependencies are installed. It creates temporary
projects, invokes the actual CLI and programmatic API, and bounds child-process
lifetimes so context leaks fail tests instead of hanging the runner. Watch tests
wait for callbacks or output changes rather than assuming a fixed build duration.
Temporary projects and watch processes are cleaned up after success or failure.
The contributor test runner uses `node --test` (Node 18.1+); CI uses the latest
patches of the Node 18 and Node 24 lines. The package's runtime requirement stays
at Node 18.0+.

## Coverage

These tests cover the wrapper's contract: configuration and option forwarding,
group selection, plugin composition, callbacks, lifecycle, CLI behavior, types,
and usable package installations. Representative builds verify the integration;
compiler transformations and esbuild's internal binary layout belong to upstream.

- Multiple JS/TS and CSS groups, output execution, global defaults, group
  overrides, bundling, minification, sourcemaps, and output naming.
- Entry-point arrays, input/output pairs, records, and globs.
- Custom config paths and tag filtering through the CLI.
- Inline configuration without a config file, configFile selection, conflicting
  config sources, validation, and reusable inline configs with plugins/callbacks.
- A real virtual-module plugin shared between groups; asynchronous callbacks,
  callback counts, completion results, and repeated builds using a cached config.
- In-memory outputs, metafiles, fallback logging, warnings, and verbosity.
- Missing inputs, syntax errors, invalid options/configuration, rejected
  callbacks, failure exit codes, and context disposal after failed builds or
  partial watch setup.
- Initial watch builds, dependency edits, error recovery, unaffected groups,
  per-build callbacks, and CLI watch/tag filtering.
- Watch handles dispose all selected groups, allow repeated/concurrent disposal,
  wait for active callbacks, and release the process without forced termination.
- Public declarations checked against the installed esbuild types, including
  invalid consumer options that must remain type errors.
- Explicit `allowOverwrite` option forwarding.

## Package installation

```sh
npm run test:package
```

This separate suite requires npm registry access. It packs the working tree and
installs the tarball into clean consumer projects, once normally and once with
`--omit=optional`. It verifies the actual installed esbuild version, the installed
CLI, programmatic builds, executable outputs, and the declarations shipped in the
package. It does not inspect esbuild's internal binary filenames or layout.

Before installation, it checks that the tarball contains the runtime sources,
public declarations, package metadata, README, and license. Files outside that
allowlist, including local tooling and development documentation, fail the check.

Consumer overrides select the exact esbuild version installed in the checkout,
including candidates outside the declared dependency range. They do not alter
the package's dependency contract. Omitting optional dependencies checks that our
package remains usable in that installation mode.

## Version matrix

[The compatibility workflow](../.github/workflows/test.yml) runs both suites on
Linux with Node 18 and 24 against esbuild 0.22.0, 0.27.7, 0.28.0, and 0.28.2.
It also runs both suites on macOS and Windows with Node 24 and esbuild 0.28.2.
The existing release workflow runs `npm test` before publishing.

To test a candidate locally without changing the manifest or lockfile:

```sh
npm install --no-save --package-lock=false esbuild@0.28.2
npm test
npm run test:package
npm ci
```

The final `npm ci` restores locked dependencies. Output formatting and generated
identifier names may change between esbuild versions; tests check file structure
and runtime behavior rather than exact bundle snapshots.

## Validation evidence

On 2026-11-30, the initial compatibility run passed both suites locally on Linux
in all eight combinations below, before removing the upstream-specific assertions:

| esbuild | Node 18.20.8 | Node 24.22.3 |
| --- | --- | --- |
| 0.22.0 | Passed | Passed |
| 0.27.7 | Passed | Passed |
| 0.28.0 | Passed | Passed |
| 0.28.2 | Passed | Passed |

After narrowing the scope, both suites passed against locked esbuild 0.27.0 and
candidate 0.28.2 on Node 22.23.3: 22 wrapper tests passed with no skips for each
version, along with both normal and omitted-optional package installations.
Locked dependencies were restored with `npm ci` afterward.

The tests exposed existing wrapper bugs: appending the internal logging plugin
mutated shared plugin arrays, causing duplicate callbacks/results; storing labels
on config groups broke subsequent builds with the cached config; and rejected
builds left contexts alive. The wrapper now copies groups and plugin arrays and
disposes contexts when builds or watch setup fail. Regression tests cover these
behaviors.

The maintainer confirmed that all jobs in the GitHub compatibility workflow
passed, including macOS and Windows. With that checkpoint complete, the supported
esbuild range is `>=0.22.0 <0.29.0`.

After widening the range, a clean `npm ci` installed locked esbuild 0.28.2 and all
22 wrapper tests passed on Node 22.23.3. Both package-install modes passed as
well. An additional fresh consumer installed the packed package without
dependency overrides, resolved esbuild 0.28.2, and built and executed its output
successfully.
