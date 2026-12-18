# W7-GrammatikEngine: Build des Orthos-Grammatik-Kerns (vorbehaltlich C0). Baut zweimal nach cargo clean und
# vergleicht die SHA-256-Werte (Reproduzierbarkeit); Ergebnis nach dist\orthos_grammar_core.wasm.
# Erlaubt: cargo clean/build/test in diesem Crate. Keine Downloads, keine Crates.
param([switch]$Once)
$ErrorActionPreference = 'Stop'
$crate = Split-Path -Parent $MyInvocation.MyCommand.Path
$dist = Join-Path $crate 'dist'
$art = Join-Path $crate 'target\wasm32-unknown-unknown\release\orthos_grammar_core.wasm'
New-Item -ItemType Directory -Force $dist | Out-Null
# GL-A1: Quellbaum-Hash für build_revision (ogc/<Version>/<Quellbaum-Hash>/...); der Kern liest ihn zur Compilezeit (option_env).
$env:ORTHOS_SRC_HASH = (& node (Join-Path $crate 'tools\quellbaum-hash.mjs') $crate | Out-String).Trim()
if ($env:ORTHOS_SRC_HASH -notmatch '^[0-9a-f]{16}$') { throw "Quellbaum-Hash ungültig: $($env:ORTHOS_SRC_HASH)" }
# Use a stable virtual crate path, even when the checkout contains spaces.
$previousFlags = $env:CARGO_ENCODED_RUSTFLAGS
$previousTarget = $env:CARGO_TARGET_DIR
$env:CARGO_TARGET_DIR = Join-Path $crate 'target'
Push-Location $crate
try {
  $sysroot = (& rustc --print sysroot | Out-String).Trim()
  $commit = (& rustc --version --verbose | Select-String '^commit-hash: ([a-f0-9]{40})$').Matches.Groups[1].Value
  if (-not $sysroot -or -not $commit) { throw 'Cannot identify the Rust toolchain' }
  # With rust-src installed, rustc expands /rustc/<commit>/library to a local path.
  $env:CARGO_ENCODED_RUSTFLAGS = @(
    "--remap-path-prefix=$crate=orthos-core"
    "--remap-path-prefix=$sysroot\lib/rustlib/src/rust\library=/rustc/$commit/library/"
  ) -join [char]31
  & cargo clean; if ($LASTEXITCODE -ne 0) { throw 'cargo clean' }
  & cargo build --offline --locked --release --target wasm32-unknown-unknown --lib; if ($LASTEXITCODE -ne 0) { throw 'build 1' }
  $h1 = (Get-FileHash -Algorithm SHA256 -LiteralPath $art).Hash
  if (-not $Once) {
    & cargo clean; if ($LASTEXITCODE -ne 0) { throw 'cargo clean 2' }
    & cargo build --offline --locked --release --target wasm32-unknown-unknown --lib; if ($LASTEXITCODE -ne 0) { throw 'build 2' }
    $h2 = (Get-FileHash -Algorithm SHA256 -LiteralPath $art).Hash
    if ($h1 -ne $h2) { throw "nicht reproduzierbar: $h1 != $h2" }
  }
  $module = [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($art))
  if ($module.Contains($sysroot) -or $module.Contains($crate)) { throw 'Local path in WebAssembly output' }
  Copy-Item -LiteralPath $art -Destination (Join-Path $dist 'orthos_grammar_core.wasm') -Force
} finally {
  Pop-Location
  $env:CARGO_ENCODED_RUSTFLAGS = $previousFlags
  $env:CARGO_TARGET_DIR = $previousTarget
}
"SHA256 $h1 $((Get-Item (Join-Path $dist 'orthos_grammar_core.wasm')).Length) Byte"
