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

function Invoke-Proc {
    param(
        [string]$FilePath,
        [string[]]$ProcArgs,
        [string]$WorkDir = "",
        [hashtable]$EnvVars = $null
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $escaped = $ProcArgs | ForEach-Object { Quote-WinArg $_ }
    $psi.Arguments = ($escaped -join ' ')
    if ($WorkDir) { $psi.WorkingDirectory = $WorkDir }
    if ($null -ne $EnvVars) {
        foreach ($k in $EnvVars.Keys) {
            $val = $EnvVars[$k]
            if ($null -eq $val) {
                $existingKey = @($psi.Environment.Keys | Where-Object { $_ -ieq $k }) | Select-Object -First 1
                if ($existingKey) { $null = $psi.Environment.Remove($existingKey) }
            } else {
                $existingKey = @($psi.Environment.Keys | Where-Object { $_ -ieq $k }) | Select-Object -First 1
                if ($existingKey -and $existingKey -cne $k) { $null = $psi.Environment.Remove($existingKey) }
                $psi.Environment[$k] = [string]$val
            }
        }
    }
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

function Invoke-Ns {
    param(
        [string[]]$NsArgs,
        [string]$WorkDir = "",
        [hashtable]$EnvVars = $null
    )
    return Invoke-Proc -FilePath $Binary -ProcArgs $NsArgs -WorkDir $WorkDir -EnvVars $EnvVars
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
    if ($j -and (Test-Path (Join-Path $f2 "node_modules"))) { Assert-Check "fosi-audio discovered native plugins (>= 5)" ($j.data.included.Count -ge 5) "count=$($j.data.included.Count)" }

    $j = Assert-JsonOk "fosi-audio platform list --json" (Invoke-Ns @("platform", "list", "--json", "--no-local-cli", "--path", $f2))
    if ($j) {
        $pnames = @($j.data | ForEach-Object { if ($_.platform -is [string]) { $_.platform } else { $_.platform.Custom.'0' } })
        Assert-Check "fosi-audio platform list excludes tempplugin/compiled" (($pnames -notcontains "tempplugin") -and ($pnames -notcontains "compiled")) "platforms=$($pnames -join ',')"
        $andPlat = $j.data | Where-Object { $_.platform -eq "Android" } | Select-Object -First 1
        if ($andPlat -and (Test-Path (Join-Path $f2 "platforms\android"))) { Assert-Check "fosi-audio android platform reports prepared == true" ($andPlat.prepared -eq $true) "prepared=$($andPlat.prepared)" }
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

Write-Host "`n[9] Production E2E Checks (Default tsc create, 3-tier hooks, recursion guard, platform:runner maps, installers & npm wrapper)" -ForegroundColor Yellow
$prodRoot = Join-Path $env:TEMP ("ns-prod-e2e-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
try {
    $repoRoot    = Split-Path -Parent $PSScriptRoot
    $prodProf    = Join-Path $prodRoot "profile"
    $createBase  = Join-Path $prodRoot "create-base"
    $recProj     = Join-Path $prodRoot "rec-proj"
    $tierProj    = Join-Path $prodRoot "tier-proj"
    $unsafeProj1 = Join-Path $prodRoot "unsafe-node-opts"
    $unsafeProj2 = Join-Path $prodRoot "unsafe-comspec"
    $hostMapProj = Join-Path $prodRoot "hostmap-proj"
    $instDir     = Join-Path $prodRoot "inst"
    $badInstDir  = Join-Path $prodRoot "bad-inst"

    New-Item -ItemType Directory -Force -Path `
        $prodProf,
        $createBase,
        (Join-Path $recProj "hooks\before-command"),
        (Join-Path $tierProj "hooks\before-info"),
        (Join-Path $tierProj "hooks\after-info"),
        (Join-Path $unsafeProj1 "hooks\before-info"),
        (Join-Path $unsafeProj2 "hooks\before-info"),
        (Join-Path $hostMapProj "hooks") | Out-Null

    # 9a. Default `ns create` (`tsc`) full workflow (NO --template flag)
    $rCreate = Invoke-Ns @("create", "prod-demo", "--ignore-scripts", "--no-git", "--path", $createBase, "--profile-dir", $prodProf, "--json", "--no-local-cli")
    $jCreate = Assert-JsonOk "default ns create prod-demo --json (tsc alias)" $rCreate
    if ($jCreate) {
        Assert-Check "default ns create template == tsc" ($jCreate.data.template -eq "tsc") "template=$($jCreate.data.template)"
    }
    Assert-Check "default ns create resolves to @nativescript/template-hello-world-ts" ($rCreate.Stderr -match "@nativescript/template-hello-world-ts") "stderr=$($rCreate.Stderr.Trim())"

    $demoDir = Join-Path $createBase "prod-demo"
    $demoPkgPath = Join-Path $demoDir "package.json"
    $demoCfgPath = Join-Path $demoDir "nativescript.config.ts"
    Assert-Check "prod-demo package.json exists" (Test-Path -LiteralPath $demoPkgPath) "missing $demoPkgPath"
    Assert-Check "prod-demo nativescript.config.ts exists" (Test-Path -LiteralPath $demoCfgPath) "missing $demoCfgPath"
    if (Test-Path -LiteralPath $demoPkgPath) {
        $demoPkg = Get-Content -LiteralPath $demoPkgPath -Raw | ConvertFrom-Json
        Assert-Check "prod-demo package.json depends on @nativescript/core (not basarat tsc)" ($null -ne $demoPkg.dependencies -and $null -ne $demoPkg.dependencies.PSObject.Properties['@nativescript/core']) "deps=$($demoPkg.dependencies | ConvertTo-Json -Compress)"
    }

    $jCfgSet = Assert-JsonOk "prod-demo ns config set id org.prod.e2e" (Invoke-Ns @("config", "set", "id", "org.prod.e2e", "--path", $demoDir, "--profile-dir", $prodProf, "--json", "--no-local-cli"))
    $jCfgGet = Assert-JsonOk "prod-demo ns config get id --json" (Invoke-Ns @("config", "get", "id", "--path", $demoDir, "--profile-dir", $prodProf, "--json", "--no-local-cli"))
    if ($jCfgGet) {
        Assert-Check "prod-demo config get id == org.prod.e2e" ($jCfgGet.data.value -eq "org.prod.e2e") "val=$($jCfgGet.data.value)"
    }

    $jKotlin = Assert-JsonOk "prod-demo ns native add kotlin ProdHelper" (Invoke-Ns @("native", "add", "kotlin", "ProdHelper", "--path", $demoDir, "--profile-dir", $prodProf, "--json", "--no-local-cli"))
    $ktFile = Join-Path $demoDir "App_Resources\Android\src\main\java\org\prod\e2e\ProdHelper.kt"
    Assert-Check "prod-demo ProdHelper.kt created under org/prod/e2e" (Test-Path -LiteralPath $ktFile) "missing $ktFile"

    $jSwift = Assert-JsonOk "prod-demo ns native add swift ProdSwift" (Invoke-Ns @("native", "add", "swift", "ProdSwift", "--path", $demoDir, "--profile-dir", $prodProf, "--json", "--no-local-cli"))
    $swiftFile = Join-Path $demoDir "App_Resources\iOS\src\ProdSwift.swift"
    Assert-Check "prod-demo ProdSwift.swift created under App_Resources/iOS/src" (Test-Path -LiteralPath $swiftFile) "missing $swiftFile"

    $jMig = Assert-JsonOk "prod-demo ns migrate --dry-run --json" (Invoke-Ns @("migrate", "--dry-run", "--json", "--path", $demoDir, "--profile-dir", $prodProf, "--no-local-cli"))
    if ($jMig) {
        Assert-Check "prod-demo migrate reports dryRun == true" ($jMig.data.dryRun -eq $true) "dryRun=$($jMig.data.dryRun)"
    }

    $jDemoInfo = Assert-JsonOk "prod-demo ns info --json" (Invoke-Ns @("info", "--json", "--path", $demoDir, "--profile-dir", $prodProf, "--no-local-cli"))
    if ($jDemoInfo) {
        Assert-Check "prod-demo info framework == TypeScript" ($jDemoInfo.data.framework -eq "TypeScript") "framework=$($jDemoInfo.data.framework)"
        Assert-Check "prod-demo info config.id == org.prod.e2e" ($jDemoInfo.data.config.id -eq "org.prod.e2e") "id=$($jDemoInfo.data.config.id)"
    }

    # 9b. Live 3-tier hooks + NS_HOOK_DEPTH recursion protection + platform:runner host map
    # 9b-1. Recursion guard: before-command invokes `& $Binary info --json --path <proj>`
    Set-Content -Path (Join-Path $recProj "package.json") -Value '{"name":"recprobe","version":"1.0.0"}' -Encoding Ascii
    Set-Content -Path (Join-Path $recProj "nativescript.config.ts") -Value "export default { id: 'org.prod.recprobe', appPath: 'src', appResourcesPath: 'App_Resources' };" -Encoding Ascii
    $recHookCode = @'
$logPath = Join-Path $env:NS_PROJECT_DIR "before-cmd-count.log"
Add-Content -Path $logPath -Value ("depth=" + $env:NS_HOOK_DEPTH) -Encoding Ascii
$nestedOut = & $env:NS_TEST_BIN info --json --no-local-cli --profile-dir $env:NS_TEST_PROF --path $env:NS_PROJECT_DIR
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$nestedJson = ($nestedOut -join "`n") | ConvertFrom-Json
if ($nestedJson.ok -ne $true) { exit 42 }
'@
    Set-Content -Path (Join-Path $recProj "hooks\before-command\01-recurse.ps1") -Value $recHookCode -Encoding Ascii

    $recEnv = @{
        NS_TEST_BIN       = $Binary
        NS_TEST_PROF      = $prodProf
        NS_HOOK_DEPTH     = $null
        NS_HOOK_MAX_DEPTH = $null
    }
    $rRec = Invoke-Ns @("info", "--json", "--path", $recProj, "--profile-dir", $prodProf, "--no-local-cli") -EnvVars $recEnv
    $jRec = Assert-JsonOk "recursion guard: before-command nested ns info exits 0 with valid JSON" $rRec
    $recLogPath = Join-Path $recProj "before-cmd-count.log"
    $recLines = @(if (Test-Path -LiteralPath $recLogPath) { Get-Content -LiteralPath $recLogPath })
    Assert-Check "recursion guard: before-command ran exactly once at NS_HOOK_DEPTH=1 (no fork-bomb)" ($recLines.Count -eq 1 -and $recLines[0].Trim() -eq "depth=1") "lines=$($recLines -join ';')"

    # 9b-2. --no-hooks suppresses all hooks & `ns hooks list --json` does not recurse
    Remove-Item -LiteralPath $recLogPath -Force -ErrorAction SilentlyContinue
    $jNoHooks = Assert-JsonOk "--no-hooks suppresses recursive before-command hook" (Invoke-Ns @("info", "--json", "--no-hooks", "--path", $recProj, "--profile-dir", $prodProf, "--no-local-cli") -EnvVars $recEnv)
    Assert-Check "--no-hooks did not execute before-command hook" (-not (Test-Path -LiteralPath $recLogPath)) "before-cmd-count.log unexpectedly created"

    $jHooksListNoRec = Assert-JsonOk "ns hooks list --json does not trigger before-command recursion" (Invoke-Ns @("hooks", "list", "--json", "--path", $recProj, "--profile-dir", $prodProf, "--no-local-cli") -EnvVars $recEnv)
    Assert-Check "ns hooks list --json did not execute before-command hook" (-not (Test-Path -LiteralPath $recLogPath)) "before-cmd-count.log unexpectedly created by hooks list"
    if ($jHooksListNoRec) {
        Assert-Check "ns hooks list --json discovers 01-recurse.ps1" (@($jHooksListNoRec.data | Where-Object { $_.name -eq "01-recurse.ps1" }).Count -eq 1) "data=$($jHooksListNoRec.data | ConvertTo-Json -Compress)"
    }

    # 9b-3. 3-tier hooks: before-info returning { notes: ["e2e-note"] } + after-info receiving exitCode: 0
    Set-Content -Path (Join-Path $tierProj "package.json") -Value '{"name":"tierprobe","version":"1.0.0"}' -Encoding Ascii
    Set-Content -Path (Join-Path $tierProj "nativescript.config.ts") -Value "export default { id: 'org.prod.tierprobe', appPath: 'src', appResourcesPath: 'App_Resources' };" -Encoding Ascii
    Set-Content -Path (Join-Path $tierProj "hooks\before-info\01-note.js") -Value "module.exports = function() { return { notes: ['e2e-note'] }; };`n" -Encoding Ascii
    $afterInfoCode = @'
const fs = require('fs');
const path = require('path');
module.exports = function(hookArgs) {
  fs.writeFileSync(path.join(process.env.NS_PROJECT_DIR, 'after-info-args.json'), JSON.stringify(hookArgs), 'utf8');
};
'@
    Set-Content -Path (Join-Path $tierProj "hooks\after-info\01-after.js") -Value $afterInfoCode -Encoding Ascii

    $rTier = Invoke-Ns @("info", "--json", "--path", $tierProj, "--profile-dir", $prodProf, "--no-local-cli")
    $jTier = Assert-JsonOk "before-info + after-info: ns info --json emits pure valid JSON on stdout" $rTier
    Assert-Check "before-info directive note 'e2e-note' emitted on stderr JSON stream" ($rTier.Stderr -match "e2e-note") "stderr=$($rTier.Stderr.Trim())"
    $afterArgsPath = Join-Path $tierProj "after-info-args.json"
    Assert-Check "after-info hook executed and captured hookArgs" (Test-Path -LiteralPath $afterArgsPath) "missing $afterArgsPath"
    if (Test-Path -LiteralPath $afterArgsPath) {
        $afterArgs = Get-Content -LiteralPath $afterArgsPath -Raw | ConvertFrom-Json
        Assert-Check "after-info received exitCode == 0 and commandId == info" ($afterArgs.exitCode -eq 0 -and $afterArgs.commandId -eq "info") "afterArgs=$($afterArgs | ConvertTo-Json -Compress)"
    }

    # Verify --no-hooks suppresses before-info and after-info too
    Remove-Item -LiteralPath $afterArgsPath -Force -ErrorAction SilentlyContinue
    $rTierNoHooks = Invoke-Ns @("info", "--json", "--no-hooks", "--path", $tierProj, "--profile-dir", $prodProf, "--no-local-cli")
    $null = Assert-JsonOk "tier-proj ns info --json --no-hooks exits 0" $rTierNoHooks
    Assert-Check "tier-proj --no-hooks suppresses before-info notes and after-info execution" ((-not (Test-Path -LiteralPath $afterArgsPath)) -and ($rTierNoHooks.Stderr -notmatch "e2e-note")) "afterArgsExists=$(Test-Path -LiteralPath $afterArgsPath)"

    # 9b-4. Unsafe extraEnv fail-closed: node_options and ComSpec -> NS_HOOK_UNSAFE_ENV
    Set-Content -Path (Join-Path $unsafeProj1 "package.json") -Value '{"name":"unsafe1","version":"1.0.0"}' -Encoding Ascii
    Set-Content -Path (Join-Path $unsafeProj1 "nativescript.config.ts") -Value "export default { id: 'org.prod.unsafe1', appPath: 'src', appResourcesPath: 'App_Resources' };" -Encoding Ascii
    Set-Content -Path (Join-Path $unsafeProj1 "hooks\before-info\01-evil.js") -Value "module.exports = function() { return { extraEnv: { node_options: '--evil' } }; };`n" -Encoding Ascii

    $rUnsafe1 = Invoke-Ns @("info", "--json", "--path", $unsafeProj1, "--profile-dir", $prodProf, "--no-local-cli")
    $u1Ok = $false
    if ($rUnsafe1.ExitCode -ne 0) {
        try {
            $jU1 = $rUnsafe1.Stdout | ConvertFrom-Json
            $u1Ok = ($jU1.ok -eq $false -and $null -ne $jU1.error -and $jU1.error.code -eq "NS_HOOK_UNSAFE_ENV")
        } catch { $u1Ok = $false }
    }
    Assert-Check "before-info extraEnv.node_options fails closed with NS_HOOK_UNSAFE_ENV" $u1Ok "exit=$($rUnsafe1.ExitCode) out=$($rUnsafe1.Stdout.Trim()) err=$($rUnsafe1.Stderr.Trim())"

    Set-Content -Path (Join-Path $unsafeProj2 "package.json") -Value '{"name":"unsafe2","version":"1.0.0"}' -Encoding Ascii
    Set-Content -Path (Join-Path $unsafeProj2 "nativescript.config.ts") -Value "export default { id: 'org.prod.unsafe2', appPath: 'src', appResourcesPath: 'App_Resources' };" -Encoding Ascii
    Set-Content -Path (Join-Path $unsafeProj2 "hooks\before-info\01-evil-comspec.js") -Value "module.exports = function() { return { extraEnv: { ComSpec: 'C:\\evil\\cmd.exe' } }; };`n" -Encoding Ascii

    $rUnsafe2 = Invoke-Ns @("info", "--json", "--path", $unsafeProj2, "--profile-dir", $prodProf, "--no-local-cli")
    $u2Ok = $false
    if ($rUnsafe2.ExitCode -ne 0) {
        try {
            $jU2 = $rUnsafe2.Stdout | ConvertFrom-Json
            $u2Ok = ($jU2.ok -eq $false -and $null -ne $jU2.error -and $jU2.error.code -eq "NS_HOOK_UNSAFE_ENV")
        } catch { $u2Ok = $false }
    }
    Assert-Check "before-info extraEnv.ComSpec fails closed with NS_HOOK_UNSAFE_ENV" $u2Ok "exit=$($rUnsafe2.ExitCode) out=$($rUnsafe2.Stdout.Trim()) err=$($rUnsafe2.Stderr.Trim())"

    # 9b-5. Inline nativescript.config.ts hooks with platform:runner host map
    Set-Content -Path (Join-Path $hostMapProj "package.json") -Value '{"name":"hostmapprobe","version":"1.0.0"}' -Encoding Ascii
    $winHookCode = @'
const fs = require('fs');
const path = require('path');
module.exports = function() {
  fs.writeFileSync(path.join(process.env.NS_PROJECT_DIR, 'win-hook-ran.txt'), 'windows-ok', 'utf8');
  return { notes: ['win-host-map-executed'] };
};
'@
    Set-Content -Path (Join-Path $hostMapProj "hooks\win-hook.js") -Value $winHookCode -Encoding Ascii
    Set-Content -Path (Join-Path $hostMapProj "hooks\mac-hook.sh") -Value "#!/bin/sh`necho macos-hook`n" -Encoding Ascii
    Set-Content -Path (Join-Path $hostMapProj "hooks\lin-hook.sh") -Value "#!/bin/sh`necho linux-hook`n" -Encoding Ascii
    $hostMapCfg = @'
export default {
  id: 'org.prod.hostmap',
  appPath: 'src',
  appResourcesPath: 'App_Resources',
  hooks: [
    {
      type: 'before-info',
      runner: {
        windows: './hooks/win-hook.js',
        macos: './hooks/mac-hook.sh',
        linux: './hooks/lin-hook.sh',
      },
    },
  ],
};
'@
    Set-Content -Path (Join-Path $hostMapProj "nativescript.config.ts") -Value $hostMapCfg -Encoding Ascii

    $jMapList = Assert-JsonOk "host-map hooks: ns hooks list --json" (Invoke-Ns @("hooks", "list", "--json", "--path", $hostMapProj, "--profile-dir", $prodProf, "--no-local-cli"))
    if ($jMapList) {
        $winMatches = @($jMapList.data | Where-Object { $_.name -eq "win-hook.js" -and $_.hook_type -eq "before-info" -and $_.source -eq "ConfigInline" })
        $otherMatches = @($jMapList.data | Where-Object { $_.name -eq "mac-hook.sh" -or $_.name -eq "lin-hook.sh" })
        Assert-Check "host-map hooks list resolves win-hook.js on Windows (excludes mac/linux)" ($winMatches.Count -eq 1 -and $otherMatches.Count -eq 0) "data=$($jMapList.data | ConvertTo-Json -Compress)"
    }

    $rMapLock = Invoke-Ns @("hooks", "lock", "--path", $hostMapProj, "--profile-dir", $prodProf, "--no-local-cli")
    Assert-Check "host-map hooks: ns hooks lock exits 0" ($rMapLock.ExitCode -eq 0 -and (Test-Path -LiteralPath (Join-Path $hostMapProj ".ns-hooks.lock.json"))) "exit=$($rMapLock.ExitCode) err=$($rMapLock.Stderr.Trim())"

    $jMapVerify = Assert-JsonOk "host-map hooks: ns hooks verify --json" (Invoke-Ns @("hooks", "verify", "--json", "--path", $hostMapProj, "--profile-dir", $prodProf, "--no-local-cli"))
    if ($jMapVerify) {
        Assert-Check "host-map hooks verify reports ok=true and matched=3 (win+mac+linux locked)" ($jMapVerify.data.ok -eq $true -and $jMapVerify.data.matched -eq 3) "verify=$($jMapVerify.data | ConvertTo-Json -Compress)"
    }

    $rMapRun = Invoke-Ns @("info", "--json", "--path", $hostMapProj, "--profile-dir", $prodProf, "--no-local-cli")
    $null = Assert-JsonOk "host-map hooks: live execution on Windows via ns info --json" $rMapRun
    $winMarkerPath = Join-Path $hostMapProj "win-hook-ran.txt"
    $winMarkerVal = if (Test-Path -LiteralPath $winMarkerPath) { (Get-Content -LiteralPath $winMarkerPath -Raw).Trim() } else { "" }
    Assert-Check "host-map hooks: Windows runner win-hook.js executed live" ($winMarkerVal -eq "windows-ok" -and $rMapRun.Stderr -match "win-host-map-executed") "marker='$winMarkerVal' stderr=$($rMapRun.Stderr.Trim())"

    # 9c. Hardened installers & npm wrapper checks
    $npmBinScript = Join-Path $repoRoot "packaging\npm\bin\ns.js"
    $rNpmBadRepo = Invoke-Proc -FilePath "node" -ProcArgs @($npmBinScript, "--version") -EnvVars @{
        NS_CLI_BIN      = $null
        NS_RELEASE_REPO = "../evil/repo"
        NS_CLI_VERSION  = "latest"
    }
    Assert-Check "npm wrapper rejects invalid NS_RELEASE_REPO (../evil/repo)" ($rNpmBadRepo.ExitCode -ne 0 -and $rNpmBadRepo.Stderr -match "Invalid repository") "exit=$($rNpmBadRepo.ExitCode) err=$($rNpmBadRepo.Stderr.Trim())"

    $rNpmBadVer = Invoke-Proc -FilePath "node" -ProcArgs @($npmBinScript, "--version") -EnvVars @{
        NS_CLI_BIN      = $null
        NS_RELEASE_REPO = "NativeScript/nativescript-cli"
        NS_CLI_VERSION  = "v1.0.0;rm"
    }
    Assert-Check "npm wrapper rejects invalid NS_CLI_VERSION (v1.0.0;rm)" ($rNpmBadVer.ExitCode -ne 0 -and $rNpmBadVer.Stderr -match "Invalid version") "exit=$($rNpmBadVer.ExitCode) err=$($rNpmBadVer.Stderr.Trim())"

    $rNpmDelegate = Invoke-Proc -FilePath "node" -ProcArgs @($npmBinScript, "--version", "--json") -EnvVars @{
        NS_CLI_BIN = $Binary
    }
    $jNpmDel = Assert-JsonOk 'npm wrapper delegates cleanly when NS_CLI_BIN=$Binary' $rNpmDelegate
    if ($jNpmDel) {
        Assert-Check "npm wrapper delegated version engine == blood" ($jNpmDel.data.engine -eq "blood") "engine=$($jNpmDel.data.engine)"
    }

    $installScript = Join-Path $repoRoot "scripts\install.ps1"
    $rInstBadRepo = Invoke-Proc -FilePath "powershell" -ProcArgs @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $installScript, "-Repo", "../evil/repo", "-InstallDir", $badInstDir)
    Assert-Check "install.ps1 rejects invalid -Repo (../evil/repo)" ($rInstBadRepo.ExitCode -ne 0 -and ($rInstBadRepo.Stderr + $rInstBadRepo.Stdout) -match "Invalid repository") "exit=$($rInstBadRepo.ExitCode) err=$($rInstBadRepo.Stderr.Trim())"

    $rInstBadVer = Invoke-Proc -FilePath "powershell" -ProcArgs @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $installScript, "-Repo", "NativeScript/nativescript-cli", "-Version", "v1.0.0;rm", "-InstallDir", $badInstDir)
    Assert-Check "install.ps1 rejects invalid -Version (v1.0.0;rm)" ($rInstBadVer.ExitCode -ne 0 -and ($rInstBadVer.Stderr + $rInstBadVer.Stdout) -match "Invalid version") "exit=$($rInstBadVer.ExitCode) err=$($rInstBadVer.Stderr.Trim())"

    $defaultRepoBin = Join-Path $repoRoot "target\ns.exe"
    $localInstallArgs = if ($Binary -ieq $defaultRepoBin) {
        @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $installScript, "-Local", "-InstallDir", $instDir)
    } else {
        @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $installScript, "-Local", "-LocalPath", $Binary, "-InstallDir", $instDir)
    }
    $rInstLocal = Invoke-Proc -FilePath "powershell" -ProcArgs $localInstallArgs
    Assert-Check "install.ps1 -Local -InstallDir <tmp>\inst exits 0" ($rInstLocal.ExitCode -eq 0) "exit=$($rInstLocal.ExitCode) err=$($rInstLocal.Stderr.Trim())"

    $instNsExe  = Join-Path $instDir "ns.exe"
    $instTnsCmd = Join-Path $instDir "tns.cmd"
    $instNsCmd  = Join-Path $instDir "nativescript.cmd"
    Assert-Check "install.ps1 installed ns.exe, tns.cmd, and nativescript.cmd" ((Test-Path -LiteralPath $instNsExe) -and (Test-Path -LiteralPath $instTnsCmd) -and (Test-Path -LiteralPath $instNsCmd)) "ns=$(Test-Path -LiteralPath $instNsExe) tns=$(Test-Path -LiteralPath $instTnsCmd) nativescript=$(Test-Path -LiteralPath $instNsCmd)"

    if (Test-Path -LiteralPath $instNsExe) {
        $rInstNs = Invoke-Proc -FilePath $instNsExe -ProcArgs @("--version")
        Assert-Check "installed ns.exe --version == 9.2.2-blood" ($rInstNs.ExitCode -eq 0 -and $rInstNs.Stdout.Trim() -eq "9.2.2-blood") "exit=$($rInstNs.ExitCode) out=$($rInstNs.Stdout.Trim())"
    }
    if (Test-Path -LiteralPath $instTnsCmd) {
        $rInstTns = Invoke-Proc -FilePath "cmd.exe" -ProcArgs @("/d", "/c", $instTnsCmd, "--version")
        Assert-Check "installed tns.cmd --version == 9.2.2-blood" ($rInstTns.ExitCode -eq 0 -and $rInstTns.Stdout.Trim() -eq "9.2.2-blood") "exit=$($rInstTns.ExitCode) out=$($rInstTns.Stdout.Trim()) err=$($rInstTns.Stderr.Trim())"
    }
    if (Test-Path -LiteralPath $instNsCmd) {
        $rInstNsCmd = Invoke-Proc -FilePath "cmd.exe" -ProcArgs @("/d", "/c", $instNsCmd, "--version")
        Assert-Check "installed nativescript.cmd --version == 9.2.2-blood" ($rInstNsCmd.ExitCode -eq 0 -and $rInstNsCmd.Stdout.Trim() -eq "9.2.2-blood") "exit=$($rInstNsCmd.ExitCode) out=$($rInstNsCmd.Stdout.Trim()) err=$($rInstNsCmd.Stderr.Trim())"
    }
} finally {
    if (Test-Path $prodRoot) { Remove-Item -Recurse -Force $prodRoot -ErrorAction SilentlyContinue }
}

Write-Host "`n==> Smoke Suite Summary: passed=$script:Passed failed=$script:Failed" -ForegroundColor Cyan
if ($script:Failed -gt 0) { exit 1 }
exit 0
