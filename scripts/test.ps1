# Runs Blood workspace verification: check, lint, and native test.
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$TestArgs
)

$ErrorActionPreference = "Stop"
$blood = Join-Path $PSScriptRoot "blood.ps1"

Write-Host "==> blood check"
& $blood check
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> blood lint"
& $blood lint
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> blood test"
& $blood test @TestArgs
exit $LASTEXITCODE
