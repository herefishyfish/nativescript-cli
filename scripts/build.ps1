# Builds the NativeScript Blood CLI binary (`ns.exe`).
param(
    [switch]$Release,
    [string]$Output = "target/ns.exe"
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$blood = Join-Path $PSScriptRoot "blood.ps1"

$outPath = if ([System.IO.Path]::IsPathRooted($Output)) {
    $Output
} else {
    Join-Path $repoRoot $Output
}

$outDir = Split-Path -Parent $outPath
if ($outDir -and -not (Test-Path $outDir)) {
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
}

$modeFlag = if ($Release) { "--release" } else { "--dev" }
& $blood build ns.cli.main $modeFlag -o $outPath
exit $LASTEXITCODE
