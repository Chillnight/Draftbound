# Contributing to Draftbound

A bug report in English or German is welcome. A good one gives us a short route from an empty project to the problem. If the editor marks the wrong word, include the project language and a sentence you made up. For a layout issue, the window size and Windows display scale help.

Please keep actual books, backup archives, local paths and unedited logs out of issues and pull requests.

## Working on a change

Follow the [setup instructions](README.md#trying-it-on-windows) to keep your development preferences and library separate. Use a disposable project for storage, import and recovery changes. For an editor change, try typing, undoing, switching scenes and opening the project again. If you change a label, check the German and English views.

After `npm ci`, fetch the pinned Electron runtime once so the license check can read its bundled notices. Starting the app also downloads it. Before opening a pull request, run

```powershell
npm run release:check
node node_modules/electron/install.js
node scripts/audit-language-licenses.mjs --w6-source-root .
npm test
```

The default tests cover the source edition. The grammar and packaging groups have additional requirements. Keep unrelated formatting out of the diff. Explain what you saw, what changed and which checks you ran.

## Orthos

The German grammar engine lives in [language-engine/orthos-grammar/core](language-engine/orthos-grammar/core). The JavaScript client, Rust rules and version checks belong together. The loader checks both the binary digest and the engine revision before accepting a module.

The current tree omits the precompiled WebAssembly file. Without it, the German editor reports a partial check. For a complete grammar run, put the matching verified module in `language-engine/orthos-grammar/core/dist/orthos_grammar_core.wasm` and run `npm run test:grammar`. This includes the analysis contract and the F12 and F13 client cases. Never bypass the integrity checks to make a local module load.

Install Rust 1.97.0 with the wasm32-unknown-unknown target and the components in rust-toolchain.toml. From a clean checkout on Windows, run

```powershell
& .\language-engine\orthos-grammar\core\build.ps1
npm run test:grammar
```

The script cleans the crate target, builds twice offline and compares the results. It passes `--remap-path-prefix=<absolute core directory>=orthos-core` to Rust. The 0.3.31 module has SHA-256 `c45c8bfc6858b8aaa129726a56be222df651c97e0104a5722cc77dbfee914460`. Check the output for local paths and review both loader pins before shipping. Keep binaries out of source commits.

## Windows packaging

`npm run test:packaging` contains native installer checks and build receipt tests. Some tests compile and run a Windows helper. Use a disposable Windows environment for them. The app starts the regular interactive installer only after a user checks for an update and accepts the specific release. The installer handles consent, path and version checks, and rollback.

### Public updates

The [packaged configuration](desktop/public-feed.json) contains two empty values. With that exact configuration, desktop builds check the latest published GitHub release once after the library opens. The request sends no project data, account details or installed version. Users can turn it off in **Updates** and still check manually. A missing or invalid configuration disables discovery. Opening the dialog itself makes no request.

Only the fixed GitHub version lookup allows X25519 and AES-128-GCM over TLS 1.3 when the preferred suite is unavailable. The app reads the version from the release tag and discards links and assets. Users download the installer from the fixed Releases page. A configured signed feed replaces this lookup entirely. A failed signed check never switches to GitHub. Only an explicit signed check can offer installation.

For a release, set `feedBaseURL` to an approved HTTPS directory ending in a slash and `publisherSpki` to the publisher's base64 DER public key before packaging. The publisher must keep its private key outside the checkout. The client never asks for it. Verify the origin with the packaged runtime and review the public key independently. The [transport](desktop/public-update-transport.mjs) requires TLS 1.3, X25519MLKEM768 and TLS_AES_256_GCM_SHA384 with certificate and hostname verification. The [manifest](desktop/public-update-metadata.mjs) uses ML-DSA-87 and binds the setup's SHA-384 digest, size, version, expiry and target.

After checking the build receipt, use `node scripts/generate-public-update-feed.mjs --build-id <id> --key-file <absolute-external-path> --notes-file <release-notes>` to prepare metadata locally. This command does not publish anything. Verify the release on a separate test installation before distribution. Keep the approved origin and public key stable across upgrades. Plan any change of trust separately.

The [source archive inventory](LICENSES/SOURCES.md) describes the language resources. To prepare and then verify the matching companion from the repository root, run

```powershell
node scripts/prepare-release-companion.mjs --write --source-root "orthos-w6=$((Get-Location).Path)"
node scripts/prepare-release-companion.mjs --source-root "orthos-w6=$((Get-Location).Path)"
```

The companion belongs alongside the corresponding release. Review the licenses of any new material before proposing it for inclusion.
