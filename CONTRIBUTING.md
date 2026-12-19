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

The script cleans the crate target, builds twice offline and compares the results. It passes `--remap-path-prefix=<absolute core directory>=orthos-core` to Rust. The 0.3.32 module has SHA-256 `e3a79ad161a341d6139b0306cd8e56720ff3b1b878a712b73165857c0f719386`. Check the output for local paths and review both loader pins before shipping. Keep binaries out of source commits.

## Windows packaging

`npm run test:packaging` contains native installer checks and build receipt tests. Some tests compile and run a Windows helper. Use a disposable Windows environment for them. The app starts the regular interactive installer only after a user checks for an update and accepts the specific release. The installer handles consent, path and version checks, and rollback.

### Public updates

The Windows app uses the [packaged GitHub repository and public key](desktop/public-feed.json). After the library opens, it looks up the latest stable tag and verifies the signed release information. It sends no project data, account details or installed version. Users can turn off startup checks. Opening Updates from the menu stays local. Only **Check for updates** can prepare an installation, and only **Install** starts the installer download.

The GitHub API supplies a version label. The [transport](desktop/public-update-transport.mjs) builds both asset paths from that version and allows one HTTPS redirect to the repository's directory on the GitHub release CDN. Each connection verifies the certificate and host, requires TLS 1.3 and prefers X25519MLKEM768 with AES-256-GCM. Only these GitHub requests may also use X25519 and AES-128-GCM. A separately configured HTTPS directory still requires the hybrid group and AES-256-GCM without redirects. Two empty settings enable version notices only. Missing or invalid settings disable checks.

The [signed manifest](desktop/public-update-metadata.mjs) binds the repository and public key, version, platform, installer name, size, SHA-384 digest and validity period using ML-DSA-87. A missing or invalid manifest cannot authorize a download or installation. An authenticated release manifest is independent of Windows Authenticode.

#### Publishing updates

1. Keep the private key outside the checkout, build inputs, CI and release files. Verify the public key fingerprint independently before packaging. The Windows maintainer can use a protected **.dpapi** file bound to the current Windows user. Keep a separate recovery plan. Changing the trust anchor requires a planned migration.
2. Build the installer and verify the build receipt. Run the command below with the receipt ID, the absolute path to the external publisher key and a plain-text changelog.

```powershell
node scripts/generate-public-update-feed.mjs --build-id <id> --key-file <absolute-external-path> --notes-file <release-notes>
```

3. This creates **latest.json** locally. Attach it and the exact verified **Draftbound-<version>-Setup.exe** to the same draft release as the source companion and checksums. Include latest.json in the checksums. Verify the draft before publishing it as **v<version>**.
4. Verify the public release and test an upgrade with a separate per-user Windows installation. Refresh the signed manifest or ship a new signed release before the metadata expires, at most 90 days after signing. The first release that includes the public key requires a manual installation for earlier users.

The [source archive inventory](LICENSES/SOURCES.md) describes the language resources. To prepare and then verify the matching companion from the repository root, run

```powershell
node scripts/prepare-release-companion.mjs --write --source-root "orthos-w6=$((Get-Location).Path)"
node scripts/prepare-release-companion.mjs --source-root "orthos-w6=$((Get-Location).Path)"
```

The companion belongs alongside the corresponding release. Review the licenses of any new material before proposing it for inclusion.
