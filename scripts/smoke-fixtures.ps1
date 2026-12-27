<#
.SYNOPSIS
    Read-only Tier 4 smoke test suite for compiled target/ns.exe against real NativeScript projects.
.DESCRIPTION
    Verifies target/ns.exe against global commands and the 4 real read-only NativeScript projects
    on disk without modifying any fixture directory.
#>
[CmdletBinding()]
param(
    [string]$Binary = (Join-Path (Split-Path -Parent $PSScriptRoot) "target\ns.exe"),
    [string]$FixturesRoot = "D:\Code\NativeScript"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $Binary)) {
    throw "Compiled binary not found at $Binary. Run .\scripts\build.ps1 first."
}

$script:Passed = 0
$script:Failed = 0

function Quote-WinArg {
    param([string]$Arg)
    if ($Arg.Length -eq 0) { return '""' }
    if ($Arg -notmatch '[\s"]') { return $Arg }
    # Escape backslashes preceding a quote, plus any trailing backslashes before the closing quote.
    $escaped = [regex]::Replace($Arg, '(\\*)"', '$1$1\"')
    $escaped = [regex]::Replace($escaped, '(\\+)$', '$1$1')
    return '"' + $escaped + '"'
}

function Invoke-Ns {
    param(
        [string[]]$NsArgs,
        [string]$WorkDir = ""
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Binary
    $escaped = $NsArgs | ForEach-Object { Quote-WinArg $_ }
    $psi.Arguments = ($escaped -join ' ')
    if ($WorkDir) { $psi.WorkingDirectory = $WorkDir }
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true

    $proc = [System.Diagnostics.Process]::Start($psi)
    $stdout = $proc.StandardOutput.ReadToEnd()
    $stderr = $proc.StandardError.ReadToEnd()
    $proc.WaitForExit()
    return [PSCustomObject]@{
        ExitCode = $proc.ExitCode
        Stdout   = $stdout
        Stderr   = $stderr
    }
}

function Assert-Check {
    param(
        [string]$Name,
        [bool]$Condition,
        [string]$Detail = ""
    )
    if ($Condition) {
        $script:Passed++
        Write-Host "  [PASS] $Name" -ForegroundColor Green
    } else {
        $script:Failed++
        Write-Host "  [FAIL] $Name :: $Detail" -ForegroundColor Red
    }
}

function Assert-JsonOk {
    param(
        [string]$Name,
        [PSCustomObject]$Res
    )
    if ($Res.ExitCode -ne 0) {
        Assert-Check $Name $false "exit=$($Res.ExitCode) stderr=$($Res.Stderr.Trim()) stdout=$($Res.Stdout.Trim())"
        return $null
    }
    try {
        $parsed = $Res.Stdout | ConvertFrom-Json
        Assert-Check $Name ($parsed.ok -eq $true) "ok=$($parsed.ok)"
        return $parsed
    } catch {
        Assert-Check $Name $false "invalid JSON: $($_.Exception.Message) :: raw=$($Res.Stdout.Trim())"
        return $null
    }
}

function Get-GitStatusSnapshot {
    param([string]$Dir)
    if (-not (Test-Path (Join-Path $Dir ".git"))) { return "" }
    $out = & git -C $Dir status --porcelain 2>$null
    return ($out -join "`n")
}

Write-Host "==> Smoke Testing: $Binary" -ForegroundColor Cyan

# 1. Global / No-Project Commands
Write-Host "`n[1] Global Commands" -ForegroundColor Yellow

$r = Invoke-Ns @("--version")
Assert-Check "ns --version exits 0 and prints 9.2.2-blood" ($r.ExitCode -eq 0 -and $r.Stdout.Trim() -eq "9.2.2-blood") "exit=$($r.ExitCode) out=$($r.Stdout.Trim())"

$r = Invoke-Ns @("--version", "--json")
$j = Assert-JsonOk "ns --version --json" $r
if ($j) { Assert-Check "version json engine == blood" ($j.data.engine -eq "blood") "engine=$($j.data.engine)" }

$r = Invoke-Ns @("--help")
Assert-Check "ns --help shows curated monochrome help referencing 110 commands" ($r.ExitCode -eq 0 -and $r.Stdout -match "DEVELOP" -and $r.Stdout -match "INSPECT" -and $r.Stdout -match "MANAGE" -and $r.Stdout -match "110" -and ($r.Stdout -notmatch "\x1b\[")) "exit=$($r.ExitCode)"

$r = Invoke-Ns @("help", "--all")
Assert-Check "ns help --all lists 110 registered commands" ($r.ExitCode -eq 0 -and $r.Stdout -match "110 registered" -and ($r.Stdout -notmatch "\x1b\[")) "exit=$($r.ExitCode)"

$r = Invoke-Ns @("help", "build", "android")
Assert-Check "ns help build android" ($r.ExitCode -eq 0 -and $r.Stdout -match "ns build android") "exit=$($r.ExitCode)"

$r = Invoke-Ns @("doctor", "android", "--json", "--no-local-cli")
Assert-Check "ns doctor android --json emits valid JSON envelope" ($r.Stdout -match '"ok":' -and $r.Stdout -match '"checks":') "exit=$($r.ExitCode)"

$r = Invoke-Ns @("device", "android", "--available-devices", "--json", "--no-local-cli")
$j = Assert-JsonOk "ns device android --available-devices --json" $r

$r = Invoke-Ns @("autocomplete", "status", "--json", "--no-local-cli")
$j = Assert-JsonOk "ns autocomplete status --json" $r

$r = Invoke-Ns @("bild", "androd", "--no-local-cli")
Assert-Check "unknown command exits 2 with fuzzy suggestion 'build android'" ($r.ExitCode -eq 2 -and $r.Stderr -match "build android") "exit=$($r.ExitCode) stderr=$($r.Stderr.Trim())"

$r = Invoke-Ns @("--complete", "powershell")
Assert-Check "ns --complete powershell outputs completer" ($r.ExitCode -eq 0 -and $r.Stdout -match "Register-ArgumentCompleter") "exit=$($r.ExitCode)"

$r = Invoke-Ns @("start")
Assert-Check "non-TTY ns start exits 0 with helpful message" ($r.ExitCode -eq 0 -and $r.Stdout -match "interactive terminal") "exit=$($r.ExitCode) out=$($r.Stdout.Trim())"

$r = Invoke-Ns @("tui")
Assert-Check "non-TTY ns tui exits 0 with helpful message" ($r.ExitCode -eq 0 -and $r.Stdout -match "interactive terminal") "exit=$($r.ExitCode) out=$($r.Stdout.Trim())"

# 2. Fixture 1: bluesky-nativescript (React)
$f1 = Join-Path $FixturesRoot "bluesky-nativescript"
if (Test-Path $f1) {
    Write-Host "`n[2] Fixture: bluesky-nativescript (React)" -ForegroundColor Yellow
    $before = Get-GitStatusSnapshot $f1

    $j = Assert-JsonOk "bluesky info --json" (Invoke-Ns @("info", "--json", "--no-local-cli", "--path", $f1))
    if ($j) {
        Assert-Check "bluesky framework == React" ($j.data.framework -eq "React") "framework=$($j.data.framework)"
        Assert-Check "bluesky appPath == app" ($j.data.config.appPath -eq "app") "appPath=$($j.data.config.appPath)"
        Assert-Check "bluesky id == org.nativescript.bluesky" ($j.data.config.id -eq "org.nativescript.bluesky") "id=$($j.data.config.id)"
        Assert-Check "bluesky config parsed natively (NativeStaticTs)" ($j.data.config.source_kind -eq "NativeStaticTs") "source_kind=$($j.data.config.source_kind)"
    }

    $j = Assert-JsonOk "bluesky config get android.v8Flags" (Invoke-Ns @("config", "get", "android.v8Flags", "--json", "--no-local-cli", "--path", $f1))
    if ($j) { Assert-Check "bluesky v8Flags == --expose_gc" ($j.data.value -eq "--expose_gc") "val=$($j.data.value)" }

    $null = Assert-JsonOk "bluesky plugin list --json" (Invoke-Ns @("plugin", "list", "--json", "--no-local-cli", "--path", $f1))
    $null = Assert-JsonOk "bluesky plugin scan --json" (Invoke-Ns @("plugin", "scan", "--json", "--no-local-cli", "--path", $f1))
    $null = Assert-JsonOk "bluesky fonts --json" (Invoke-Ns @("fonts", "--json", "--no-local-cli", "--path", $f1))
    $null = Assert-JsonOk "bluesky hooks list --json" (Invoke-Ns @("hooks", "list", "--json", "--no-local-cli", "--path", $f1))
    $j = Assert-JsonOk "bluesky platform list --json" (Invoke-Ns @("platform", "list", "--json", "--no-local-cli", "--path", $f1))
    if ($j) {
        $pnames = @($j.data | ForEach-Object { if ($_.platform -is [string]) { $_.platform } else { $_.platform.Custom.'0' } })
        Assert-Check "bluesky platform list excludes tempplugin/compiled" (($pnames -notcontains "tempplugin") -and ($pnames -notcontains "compiled")) "platforms=$($pnames -join ',')"
        $andPlat = $j.data | Where-Object { $_.platform -eq "Android" } | Select-Object -First 1
        if ($andPlat) { Assert-Check "bluesky android platform reports prepared == true" ($andPlat.prepared -eq $true) "prepared=$($andPlat.prepared)" }
    }
    $null = Assert-JsonOk "bluesky clean --dry-run --json" (Invoke-Ns @("clean", "--dry-run", "--json", "--no-local-cli", "--path", $f1))

    $after = Get-GitStatusSnapshot $f1
    Assert-Check "bluesky fixture remained 100% read-only" ($before -eq $after) "git status changed!"
} else {
    Write-Host "`n[2] Skipping missing fixture: $f1" -ForegroundColor DarkYellow
}

# 3. Fixture 2: fosi-audio (Vue 3 + custom android.release.pluginReplacements)
$f2 = Join-Path $FixturesRoot "fosi-audio"
if (Test-Path $f2) {
    Write-Host "`n[3] Fixture: fosi-audio (Vue 3 + augmentations + heavy plugins)" -ForegroundColor Yellow
    $before = Get-GitStatusSnapshot $f2

    $j = Assert-JsonOk "fosi-audio info --json" (Invoke-Ns @("info", "--json", "--no-local-cli", "--path", $f2))
    if ($j) {
        Assert-Check "fosi-audio framework == Vue" ($j.data.framework -eq "Vue") "framework=$($j.data.framework)"
        Assert-Check "fosi-audio id == org.nativescript.fosiaudio" ($j.data.config.id -eq "org.nativescript.fosiaudio") "id=$($j.data.config.id)"
        Assert-Check "fosi-audio parsed natively (NativeStaticTs)" ($j.data.config.source_kind -eq "NativeStaticTs") "source_kind=$($j.data.config.source_kind)"
    }

    $j = Assert-JsonOk "fosi-audio config get android.release.pluginReplacements.@nativescript/localize" (Invoke-Ns @("config", "get", "android.release.pluginReplacements.@nativescript/localize", "--json", "--no-local-cli", "--path", $f2))
    if ($j) { Assert-Check "fosi-audio custom android.release augmentation preserved" ($j.data.value -eq "./app/compat/localize-release.ts") "val=$($j.data.value)" }

    $j = Assert-JsonOk "fosi-audio plugin scan --json" (Invoke-Ns @("plugin", "scan", "--json", "--no-local-cli", "--path", $f2))
    if ($j) { Assert-Check "fosi-audio discovered native plugins (>= 5)" ($j.data.included.Count -ge 5) "count=$($j.data.included.Count)" }

    $j = Assert-JsonOk "fosi-audio platform list --json" (Invoke-Ns @("platform", "list", "--json", "--no-local-cli", "--path", $f2))
    if ($j) {
        $pnames = @($j.data | ForEach-Object { if ($_.platform -is [string]) { $_.platform } else { $_.platform.Custom.'0' } })
        Assert-Check "fosi-audio platform list excludes tempplugin/compiled" (($pnames -notcontains "tempplugin") -and ($pnames -notcontains "compiled")) "platforms=$($pnames -join ',')"
        $andPlat = $j.data | Where-Object { $_.platform -eq "Android" } | Select-Object -First 1
        if ($andPlat) { Assert-Check "fosi-audio android platform reports prepared == true" ($andPlat.prepared -eq $true) "prepared=$($andPlat.prepared)" }
    }
    $null = Assert-JsonOk "fosi-audio fonts --json" (Invoke-Ns @("fonts", "--json", "--no-local-cli", "--path", $f2))
    $null = Assert-JsonOk "fosi-audio hooks list --json" (Invoke-Ns @("hooks", "list", "--json", "--no-local-cli", "--path", $f2))

    $after = Get-GitStatusSnapshot $f2
    Assert-Check "fosi-audio fixture remained 100% read-only" ($before -eq $after) "git status changed!"
} else {
    Write-Host "`n[3] Skipping missing fixture: $f2" -ForegroundColor DarkYellow
}

# 4. Fixture 3: guitar-tuner (Angular + multi-flag v8Flags + top-level packageManager)
$f3 = Join-Path $FixturesRoot "guitar-tuner"
if (Test-Path $f3) {
    Write-Host "`n[4] Fixture: guitar-tuner (Angular)" -ForegroundColor Yellow
    $before = Get-GitStatusSnapshot $f3

    $j = Assert-JsonOk "guitar-tuner info --json" (Invoke-Ns @("info", "--json", "--no-local-cli", "--path", $f3))
    if ($j) {
        Assert-Check "guitar-tuner framework == Angular" ($j.data.framework -eq "Angular") "framework=$($j.data.framework)"
        Assert-Check "guitar-tuner appPath == src" ($j.data.config.appPath -eq "src") "appPath=$($j.data.config.appPath)"
    }

    $j = Assert-JsonOk "guitar-tuner config get android.v8Flags" (Invoke-Ns @("config", "get", "android.v8Flags", "--json", "--no-local-cli", "--path", $f3))
    if ($j) { Assert-Check "guitar-tuner multi-flag v8Flags preserved" ($j.data.value -match "--turbo-fast-api-calls") "val=$($j.data.value)" }

    $j = Assert-JsonOk "guitar-tuner package-manager get" (Invoke-Ns @("package-manager", "get", "--json", "--no-local-cli", "--path", $f3))
    if ($j) { Assert-Check "guitar-tuner packageManager == npm" ($j.data.packageManager -eq "npm") "pm=$($j.data.packageManager)" }

    $null = Assert-JsonOk "guitar-tuner clean --dry-run --json" (Invoke-Ns @("clean", "--dry-run", "--json", "--no-local-cli", "--path", $f3))

    $after = Get-GitStatusSnapshot $f3
    Assert-Check "guitar-tuner fixture remained 100% read-only" ($before -eq $after) "git status changed!"
} else {
    Write-Host "`n[4] Skipping missing fixture: $f3" -ForegroundColor DarkYellow
}

# 5. Fixture 4: nativescript-windows-pokedex (Vue + windows:{} + local-CLI delegation)
$f4 = Join-Path $FixturesRoot "nativescript-windows-pokedex"
if (Test-Path $f4) {
    Write-Host "`n[5] Fixture: nativescript-windows-pokedex (Vue + Windows + Local CLI)" -ForegroundColor Yellow
    $before = Get-GitStatusSnapshot $f4

    $j = Assert-JsonOk "windows-pokedex info --json --no-local-cli" (Invoke-Ns @("info", "--json", "--no-local-cli", "--path", $f4))
    if ($j) {
        Assert-Check "windows-pokedex framework == Vue" ($j.data.framework -eq "Vue") "framework=$($j.data.framework)"
        Assert-Check "windows-pokedex id == org.nativescript.nsPokedex" ($j.data.config.id -eq "org.nativescript.nsPokedex") "id=$($j.data.config.id)"
    }

    $j = Assert-JsonOk "windows-pokedex config get windows" (Invoke-Ns @("config", "get", "windows", "--json", "--no-local-cli", "--path", $f4))
    if ($j) { Assert-Check "windows-pokedex custom windows:{} block preserved" ($j.data.value -eq "{}") "val=$($j.data.value)" }

    $null = Assert-JsonOk "windows-pokedex plugin list --json" (Invoke-Ns @("plugin", "list", "--json", "--no-local-cli", "--path", $f4))

    $after = Get-GitStatusSnapshot $f4
    Assert-Check "windows-pokedex fixture remained 100% read-only" ($before -eq $after) "git status changed!"
} else {
    Write-Host "`n[5] Skipping missing fixture: $f4" -ForegroundColor DarkYellow
}

Write-Host "`n[6] Dynamic Config (NativeStaticTs arrow callback + NodeDynamicEval temp fixtures)" -ForegroundColor Yellow
$dynDir = Join-Path $env:TEMP ("ns-dyn-smoke-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
$trulyDynDir = Join-Path $env:TEMP ("ns-trulydyn-smoke-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
try {
    New-Item -ItemType Directory -Force -Path $dynDir, $trulyDynDir | Out-Null
    Set-Content -Path (Join-Path $dynDir "package.json") -Value '{"name":"dynprobe","version":"1.0.0"}' -Encoding Ascii
    $dynConfig = @"
import { defineConfig, mergeConfig } from 'nativescript';

export default defineConfig((env) => mergeConfig(
  { id: 'org.nativescript.dynprobe' },
  { appPath: env.platform === 'ios' ? 'src-ios' : 'src-android' }
));
"@
    Set-Content -Path (Join-Path $dynDir "nativescript.config.ts") -Value $dynConfig -Encoding Ascii

    $j = Assert-JsonOk "arrow-callback config list --platform ios --json" (Invoke-Ns @("config", "list", "--json", "--platform", "ios", "--no-local-cli", "--path", $dynDir))
    if ($j) {
        Assert-Check "arrow-callback config ios id == org.nativescript.dynprobe" ($j.data.id -eq "org.nativescript.dynprobe") "id=$($j.data.id)"
        Assert-Check "arrow-callback config ios appPath == src-ios" ($j.data.appPath -eq "src-ios") "appPath=$($j.data.appPath)"
        Assert-Check "arrow-callback config ios evaluated natively (NativeStaticTs)" ($j.data.source_kind -eq "NativeStaticTs") "source_kind=$($j.data.source_kind)"
    }

    $j = Assert-JsonOk "arrow-callback config list --platform android --json" (Invoke-Ns @("config", "list", "--json", "--platform", "android", "--no-local-cli", "--path", $dynDir))
    if ($j) {
        Assert-Check "arrow-callback config android appPath == src-android" ($j.data.appPath -eq "src-android") "appPath=$($j.data.appPath)"
        Assert-Check "arrow-callback config android evaluated natively (NativeStaticTs)" ($j.data.source_kind -eq "NativeStaticTs") "source_kind=$($j.data.source_kind)"
    }

    Set-Content -Path (Join-Path $trulyDynDir "package.json") -Value '{"name":"trulydyn","version":"1.0.0"}' -Encoding Ascii
    $trulyDynConfig = @"
import { defineConfig, mergeConfig } from 'nativescript';

const suffix = [1, 2, 3].map((x) => x * 2).join('-');
export default defineConfig((env) => mergeConfig(
  { id: 'org.nativescript.trulydyn' },
  { appPath: (env.platform === 'ios' ? 'src-ios-' : 'src-android-') + suffix }
));
"@
    Set-Content -Path (Join-Path $trulyDynDir "nativescript.config.ts") -Value $trulyDynConfig -Encoding Ascii

    $j = Assert-JsonOk "truly dynamic config list --platform ios --json" (Invoke-Ns @("config", "list", "--json", "--platform", "ios", "--no-local-cli", "--path", $trulyDynDir))
    if ($j) {
        Assert-Check "truly dynamic config ios appPath == src-ios-2-4-6" ($j.data.appPath -eq "src-ios-2-4-6") "appPath=$($j.data.appPath)"
        Assert-Check "truly dynamic config ios source_kind == NodeDynamicEval" ($j.data.source_kind -eq "NodeDynamicEval") "source_kind=$($j.data.source_kind)"
    }
} finally {
    if (Test-Path $dynDir) { Remove-Item -Recurse -Force $dynDir -ErrorAction SilentlyContinue }
    if (Test-Path $trulyDynDir) { Remove-Item -Recurse -Force $trulyDynDir -ErrorAction SilentlyContinue }
}

Write-Host "`n[7] Security & Bug Regression Assertions (isolated temp dirs)" -ForegroundColor Yellow
$secRoot = Join-Path $env:TEMP ("ns-sec-smoke-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
try {
    $secProfile = Join-Path $secRoot "profile"
    $createRoot = Join-Path $secRoot "create-root"
    $cleanProj  = Join-Path $secRoot "clean-proj"
    New-Item -ItemType Directory -Force -Path $secProfile, $createRoot, $cleanProj | Out-Null

    # 7a. `ns extension uninstall ../escape` must fail with non-zero exit
    $r = Invoke-Ns @("extension", "uninstall", "../escape", "--profile-dir", $secProfile, "--no-local-cli")
    Assert-Check "extension uninstall ../escape rejected (non-zero exit)" ($r.ExitCode -ne 0) "exit=$($r.ExitCode) out=$($r.Stdout.Trim()) err=$($r.Stderr.Trim())"

    # 7b. `ns proxy set ... --json` exits 0 and NEVER echoes plaintext password
    $r = Invoke-Ns @("proxy", "set", "http://proxy:8080", "user", "supersecret", "--json", "--profile-dir", $secProfile, "--no-local-cli")
    $j = Assert-JsonOk "proxy set --json exits 0" $r
    Assert-Check "proxy set --json redacts plaintext password" ($r.Stdout -notmatch "supersecret") "stdout leaked password!"
    if ($j) {
        Assert-Check "proxy set --json sets password_set == true" ($j.data.password_set -eq $true) "password_set=$($j.data.password_set)"
    }
    $rGet = Invoke-Ns @("proxy", "get", "--json", "--profile-dir", $secProfile, "--no-local-cli")
    $null = Assert-JsonOk "proxy get --json exits 0" $rGet
    Assert-Check "proxy get --json redacts plaintext password" ($rGet.Stdout -notmatch "supersecret") "stdout leaked password!"
    $rClr = Invoke-Ns @("proxy", "clear", "--json", "--profile-dir", $secProfile, "--no-local-cli")
    $null = Assert-JsonOk "proxy clear --json exits 0" $rClr

    # 7c. `ns create` writes <tmp>\myapp\package.json and NEVER double-nests <tmp>\myapp\myapp
    $r = Invoke-Ns @("create", "myapp", "--ignore-scripts", "--no-git", "--path", $createRoot, "--profile-dir", $secProfile, "--no-local-cli")
    Assert-Check "ns create myapp exits 0" ($r.ExitCode -eq 0) "exit=$($r.ExitCode) err=$($r.Stderr.Trim())"
    Assert-Check "ns create writes <tmp>\myapp\package.json" (Test-Path (Join-Path $createRoot "myapp\package.json")) "missing myapp\package.json"
    Assert-Check "ns create does NOT double-nest <tmp>\myapp\myapp" (-not (Test-Path (Join-Path $createRoot "myapp\myapp"))) "unexpected nested myapp\myapp!"

    # 7d. `ns clean --dry-run` rejects additionalPathsToClean escaping project root
    Set-Content -Path (Join-Path $cleanProj "package.json") -Value '{"name":"cleanprobe","version":"1.0.0"}' -Encoding Ascii
    Set-Content -Path (Join-Path $cleanProj "nativescript.config.ts") -Value "export default { id: 'org.ns.cleanprobe', cli: { additionalPathsToClean: ['../escape'] } };" -Encoding Ascii
    $r = Invoke-Ns @("clean", "--dry-run", "--no-local-cli", "--path", $cleanProj, "--profile-dir", $secProfile)
    Assert-Check "ns clean --dry-run rejects ../escape traversal" ($r.ExitCode -ne 0) "exit=$($r.ExitCode) out=$($r.Stdout.Trim()) err=$($r.Stderr.Trim())"

    # 7e. `ns --complete invalid` returns usage exit code 2
    $r = Invoke-Ns @("--complete", "bogus-shell")
    Assert-Check "ns --complete bogus-shell exits 2" ($r.ExitCode -eq 2) "exit=$($r.ExitCode)"
} finally {
    if (Test-Path $secRoot) { Remove-Item -Recurse -Force $secRoot -ErrorAction SilentlyContinue }
}

Write-Host "`n[8] Wave F3 Compiled Binary E2E Checks (PNG resizer, DI hooks, custom platforms, installer)" -ForegroundColor Yellow
$e2eRoot = Join-Path $env:TEMP ("ns-e2e-smoke-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
try {
    $pngProj  = Join-Path $e2eRoot "png-proj"
    $hookProj = Join-Path $e2eRoot "hook-proj"
    $e2eProf  = Join-Path $e2eRoot "profile"
    New-Item -ItemType Directory -Force -Path $pngProj, (Join-Path $hookProj "hooks\before-prepare"), $e2eProf | Out-Null

    # 8a. Pure-Blood PNG resource generation (8x8 source PNG -> Android & iOS resized PNGs with valid signature & IHDR dimensions)
    Set-Content -Path (Join-Path $pngProj "package.json") -Value '{"name":"pngprobe","version":"1.0.0"}' -Encoding Ascii
    Set-Content -Path (Join-Path $pngProj "nativescript.config.ts") -Value "export default { id: 'org.nativescript.pngprobe', appPath: 'src', appResourcesPath: 'App_Resources' };" -Encoding Ascii
    $srcPng = Join-Path $pngProj "source-icon.png"
    Add-Type -AssemblyName System.Drawing
    $bmp = New-Object System.Drawing.Bitmap(8, 8)
    try {
        for ($x = 0; $x -lt 8; $x++) {
            for ($y = 0; $y -lt 8; $y++) {
                $bmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(255, 101, 173, 241))
            }
        }
        $bmp.Save($srcPng, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $bmp.Dispose()
    }

    $rPng = Invoke-Ns @("resources", "generate", "icons", $srcPng, "--path", $pngProj, "--profile-dir", $e2eProf, "--no-local-cli")
    Assert-Check "pure-Blood resources generate icons exits 0" ($rPng.ExitCode -eq 0) "exit=$($rPng.ExitCode) err=$($rPng.Stderr.Trim())"

    function Read-PngHeader {
        param([string]$FilePath)
        if (-not (Test-Path -LiteralPath $FilePath)) { return $null }
        $bytes = [System.IO.File]::ReadAllBytes($FilePath)
        if ($bytes.Length -lt 24) { return $null }
        $sigOk = ($bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50 -and $bytes[2] -eq 0x4E -and $bytes[3] -eq 0x47)
        $w = ([uint32]$bytes[16] -shl 24) -bor ([uint32]$bytes[17] -shl 16) -bor ([uint32]$bytes[18] -shl 8) -bor [uint32]$bytes[19]
        $h = ([uint32]$bytes[20] -shl 24) -bor ([uint32]$bytes[21] -shl 16) -bor ([uint32]$bytes[22] -shl 8) -bor [uint32]$bytes[23]
        return [PSCustomObject]@{ SigOk = $sigOk; Width = $w; Height = $h }
    }

    $andIcon = Join-Path $pngProj "App_Resources\Android\src\main\res\mipmap-mdpi\ic_launcher.png"
    $andHdr = Read-PngHeader $andIcon
    Assert-Check "Android mipmap-mdpi/ic_launcher.png valid PNG 48x48" ($null -ne $andHdr -and $andHdr.SigOk -and $andHdr.Width -eq 48 -and $andHdr.Height -eq 48) "hdr=$andHdr"

    $iosIcon = Join-Path $pngProj "App_Resources\iOS\Assets.xcassets\AppIcon.appiconset\icon-20.png"
    $iosHdr = Read-PngHeader $iosIcon
    Assert-Check "iOS AppIcon icon-20.png valid PNG 20x20" ($null -ne $iosHdr -and $iosHdr.SigOk -and $iosHdr.Width -eq 20 -and $iosHdr.Height -eq 20) "hdr=$iosHdr"

    # 8b. Classic DI JS hook discovery, lock, and verify
    Set-Content -Path (Join-Path $hookProj "package.json") -Value '{"name":"hookprobe","version":"1.0.0"}' -Encoding Ascii
    Set-Content -Path (Join-Path $hookProj "nativescript.config.ts") -Value "export default { id: 'org.nativescript.hookprobe', appPath: 'src', appResourcesPath: 'App_Resources' };" -Encoding Ascii
    $diHookCode = @'
module.exports = function($logger, $projectData, hookArgs) {
  $logger.info("DI hook executed for " + ($projectData.projectName || "hookprobe"));
};
'@
    Set-Content -Path (Join-Path $hookProj "hooks\before-prepare\di-hook.js") -Value $diHookCode -Encoding Ascii

    $jList = Assert-JsonOk "DI hook project: ns hooks list --json" (Invoke-Ns @("hooks", "list", "--json", "--path", $hookProj, "--profile-dir", $e2eProf, "--no-local-cli"))
    if ($jList) {
        Assert-Check "hooks list discovers di-hook.js" (@($jList.data | Where-Object { $_.name -eq "di-hook.js" }).Count -ge 1) "data=$($jList.data | ConvertTo-Json -Compress)"
    }
    $rLock = Invoke-Ns @("hooks", "lock", "--path", $hookProj, "--profile-dir", $e2eProf, "--no-local-cli")
    Assert-Check "DI hook project: ns hooks lock exits 0" ($rLock.ExitCode -eq 0) "exit=$($rLock.ExitCode) err=$($rLock.Stderr.Trim())"
    $jVerify = Assert-JsonOk "DI hook project: ns hooks verify --json" (Invoke-Ns @("hooks", "verify", "--json", "--path", $hookProj, "--profile-dir", $e2eProf, "--no-local-cli"))
    if ($jVerify) {
        Assert-Check "hooks verify reports ok=true and matched=1" ($jVerify.data.ok -eq $true -and $jVerify.data.matched -eq 1) "verify=$($jVerify.data | ConvertTo-Json -Compress)"
    }

    # 8c. Custom platform routing (`windows`)
    $rDocWin = Invoke-Ns @("doctor", "windows", "--json", "--profile-dir", $e2eProf, "--no-local-cli")
    Assert-Check "ns doctor windows --json emits valid doctor envelope" ($rDocWin.Stdout -match '"ok":' -and $rDocWin.Stdout -match '"checks":') "exit=$($rDocWin.ExitCode) out=$($rDocWin.Stdout.Trim())"

    $rBuildWinHelp = Invoke-Ns @("build", "windows", "--help", "--no-local-cli")
    Assert-Check "ns build windows --help routes to build|custom help" ($rBuildWinHelp.ExitCode -eq 0 -and $rBuildWinHelp.Stdout -match "ns build <platform>") "exit=$($rBuildWinHelp.ExitCode) out=$($rBuildWinHelp.Stdout.Trim())"

    # 8d. Installer syntax & `ns --help --all`
    $repoRoot = Split-Path -Parent $PSScriptRoot
    $installerPath = Join-Path $repoRoot "scripts\install.ps1"
    $parseTokens = $null
    $parseErrors = $null
    $null = [System.Management.Automation.Language.Parser]::ParseFile($installerPath, [ref]$parseTokens, [ref]$parseErrors)
    Assert-Check "scripts/install.ps1 parses with 0 PowerShell errors" ((Test-Path $installerPath) -and ($parseErrors.Count -eq 0)) "errors=$($parseErrors.Count)"

    $rHelpAllFlag = Invoke-Ns @("--help", "--all")
    Assert-Check "ns --help --all lists all 110 registered commands" ($rHelpAllFlag.ExitCode -eq 0 -and $rHelpAllFlag.Stdout -match "110 registered") "exit=$($rHelpAllFlag.ExitCode)"
} finally {
    if (Test-Path $e2eRoot) { Remove-Item -Recurse -Force $e2eRoot -ErrorAction SilentlyContinue }
}

Write-Host "`n==> Smoke Suite Summary: passed=$script:Passed failed=$script:Failed" -ForegroundColor Cyan
if ($script:Failed -gt 0) { exit 1 }
exit 0
