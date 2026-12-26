# Auto-configures Windows native Blood toolchain (Blood, NDK clang, lld-link shim, MSVC/Windows SDK LIB)
# and invokes `blood @args`, propagating $LASTEXITCODE.

$ErrorActionPreference = "Stop"

function Get-SortableVersion {
    param([string]$Name)
    $clean = ($Name -split '[-+]')[0]
    try {
        return [version]$clean
    } catch {
        return [version]"0.0"
    }
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$bloodDefaultDir = Join-Path $env:LOCALAPPDATA "Programs\Blood\bin"
$hostArch = if ($env:PROCESSOR_ARCHITECTURE -match 'ARM64') { "arm64" } else { "x64" }

$pathAdditions = New-Object System.Collections.Generic.List[string]

# 1. Locate blood.exe
$bloodCmd = Get-Command "blood.exe" -ErrorAction SilentlyContinue
if ($bloodCmd) {
    $bloodExe = $bloodCmd.Source
} elseif (Test-Path (Join-Path $bloodDefaultDir "blood.exe")) {
    $bloodExe = Join-Path $bloodDefaultDir "blood.exe"
    $pathAdditions.Add($bloodDefaultDir)
} else {
    throw "Could not find blood.exe on PATH or in '$bloodDefaultDir'."
}

# 2. Locate clang.exe (BLOOD_CC) and NDK LLVM bin if needed (sorted by [version], not lexical string)
$ndkLlvmBin = $null
$sdkRoots = @(
    $env:ANDROID_HOME,
    $env:ANDROID_SDK_ROOT,
    (Join-Path $env:LOCALAPPDATA "Android\Sdk")
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique

foreach ($sdkRoot in $sdkRoots) {
    $ndkRoot = Join-Path $sdkRoot "ndk"
    if (Test-Path $ndkRoot) {
        $latestNdk = Get-ChildItem -Path $ndkRoot -Directory -ErrorAction SilentlyContinue |
            Sort-Object { Get-SortableVersion $_.Name } -Descending |
            ForEach-Object {
                $candidate = Join-Path $_.FullName "toolchains\llvm\prebuilt\windows-x86_64\bin"
                if (Test-Path (Join-Path $candidate "clang.exe")) { $candidate }
            } | Select-Object -First 1
        if ($latestNdk) {
            $ndkLlvmBin = $latestNdk
            break
        }
    }
}

if (-not $env:BLOOD_CC -or -not (Test-Path $env:BLOOD_CC)) {
    $clangCmd = Get-Command "clang.exe" -ErrorAction SilentlyContinue
    if ($clangCmd) {
        $env:BLOOD_CC = $clangCmd.Source
    } elseif ($ndkLlvmBin) {
        $env:BLOOD_CC = Join-Path $ndkLlvmBin "clang.exe"
    }
}

if ($ndkLlvmBin) {
    $pathAdditions.Add($ndkLlvmBin)
}

# 3. Ensure lld-link.exe is available on PATH (create or refresh shim from NDK ld.lld.exe when size/timestamp differs)
$lldLinkCmd = Get-Command "lld-link.exe" -ErrorAction SilentlyContinue
if (-not $lldLinkCmd -and $ndkLlvmBin) {
    $ldLld = Join-Path $ndkLlvmBin "ld.lld.exe"
    if (Test-Path $ldLld) {
        $shimDir = Join-Path $repoRoot "blood-shim"
        $shimExe = Join-Path $shimDir "lld-link.exe"
        $needsCopy = $true
        if (Test-Path $shimExe) {
            $srcInfo = Get-Item -LiteralPath $ldLld
            $dstInfo = Get-Item -LiteralPath $shimExe
            if ($srcInfo.Length -eq $dstInfo.Length -and $srcInfo.LastWriteTimeUtc -eq $dstInfo.LastWriteTimeUtc) {
                $needsCopy = $false
            }
        }
        if ($needsCopy) {
            New-Item -ItemType Directory -Force -Path $shimDir | Out-Null
            Copy-Item -Path $ldLld -Destination $shimExe -Force
        }
        $pathAdditions.Insert(0, $shimDir)
    }
}

if ($pathAdditions.Count -gt 0) {
    $env:PATH = (($pathAdditions | Select-Object -Unique) -join ";") + ";" + $env:PATH
}

# 4. Auto-detect MSVC and Windows Kits LIB directories if not already set
$libParts = New-Object System.Collections.Generic.List[string]
if ($env:LIB) {
    foreach ($entry in ($env:LIB -split ";")) {
        if ($entry) { $libParts.Add($entry) }
    }
}

$archPattern = [regex]::Escape($hostArch)
$hasMsvcLib = ($libParts | Where-Object { $_ -match "VC\\Tools\\MSVC\\.+\\lib\\$archPattern" }).Count -gt 0
if (-not $hasMsvcLib) {
    $vsBasePaths = New-Object System.Collections.Generic.List[string]

    # Prefer vswhere.exe if installed
    $pf86 = ${env:ProgramFiles(x86)}
    if ($pf86) {
        $vswhere = Join-Path $pf86 "Microsoft Visual Studio\Installer\vswhere.exe"
        if (Test-Path $vswhere) {
            $discovered = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
            if (-not $discovered) {
                $discovered = & $vswhere -latest -products * -property installationPath 2>$null
            }
            foreach ($d in @($discovered)) {
                if ($d -and (Test-Path $d)) { $vsBasePaths.Add($d) }
            }
        }
    }

    $pf = $env:ProgramFiles
    $fallbackBases = @(
        $(if ($pf86) { Join-Path $pf86 "Microsoft Visual Studio\2022\BuildTools" }),
        $(if ($pf)   { Join-Path $pf   "Microsoft Visual Studio\2022\Enterprise" }),
        $(if ($pf)   { Join-Path $pf   "Microsoft Visual Studio\2022\Professional" }),
        $(if ($pf)   { Join-Path $pf   "Microsoft Visual Studio\2022\Community" }),
        $(if ($pf)   { Join-Path $pf   "Microsoft Visual Studio\18\Enterprise" }),
        $(if ($pf)   { Join-Path $pf   "Microsoft Visual Studio\18\Professional" }),
        $(if ($pf)   { Join-Path $pf   "Microsoft Visual Studio\18\Community" }),
        $(if ($pf86) { Join-Path $pf86 "Microsoft Visual Studio\18\BuildTools" })
    ) | Where-Object { $_ }
    foreach ($fb in $fallbackBases) { $vsBasePaths.Add($fb) }

    foreach ($vsBase in ($vsBasePaths | Select-Object -Unique)) {
        $msvcRoot = Join-Path $vsBase "VC\Tools\MSVC"
        if (Test-Path $msvcRoot) {
            $msvcLib = Get-ChildItem -Path $msvcRoot -Directory -ErrorAction SilentlyContinue |
                Sort-Object { Get-SortableVersion $_.Name } -Descending |
                ForEach-Object {
                    $candidate = Join-Path $_.FullName "lib\$hostArch"
                    if (Test-Path $candidate) { $candidate }
                } | Select-Object -First 1
            if ($msvcLib) {
                $libParts.Add($msvcLib)
                break
            }
        }
    }
}

$hasWinKitsUm = ($libParts | Where-Object { $_ -match "Windows Kits\\10\\Lib\\.+\\um\\$archPattern" }).Count -gt 0
$hasWinKitsUcrt = ($libParts | Where-Object { $_ -match "Windows Kits\\10\\Lib\\.+\\ucrt\\$archPattern" }).Count -gt 0
if (-not ($hasWinKitsUm -and $hasWinKitsUcrt)) {
    $kitLibRoots = New-Object System.Collections.Generic.List[string]
    if ($env:WindowsSdkDir) {
        $kitLibRoots.Add((Join-Path $env:WindowsSdkDir "Lib"))
    }
    if (${env:ProgramFiles(x86)}) {
        $kitLibRoots.Add((Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\Lib"))
    }
    foreach ($kitsLibRoot in ($kitLibRoots | Select-Object -Unique)) {
        if (Test-Path $kitsLibRoot) {
            $latestKit = Get-ChildItem -Path $kitsLibRoot -Directory -ErrorAction SilentlyContinue |
                Sort-Object { Get-SortableVersion $_.Name } -Descending |
                Where-Object {
                    (Test-Path (Join-Path $_.FullName "um\$hostArch")) -and
                    (Test-Path (Join-Path $_.FullName "ucrt\$hostArch"))
                } | Select-Object -First 1
            if ($latestKit) {
                if (-not $hasWinKitsUm) { $libParts.Add((Join-Path $latestKit.FullName "um\$hostArch")) }
                if (-not $hasWinKitsUcrt) { $libParts.Add((Join-Path $latestKit.FullName "ucrt\$hostArch")) }
                break
            }
        }
    }
}

if ($libParts.Count -gt 0) {
    $env:LIB = ($libParts | Select-Object -Unique) -join ";"
}

& $bloodExe @args
exit $LASTEXITCODE
