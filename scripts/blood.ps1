# Auto-configures Windows native Blood toolchain (Blood, NDK clang, lld-link shim, MSVC/Windows SDK LIB)
# and invokes `blood @args`, propagating $LASTEXITCODE.

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$bloodDefaultDir = Join-Path $env:LOCALAPPDATA "Programs\Blood\bin"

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

# 2. Locate clang.exe (BLOOD_CC) and NDK LLVM bin if needed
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
            Sort-Object Name -Descending |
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

# 3. Ensure lld-link.exe is available on PATH (create shim from NDK ld.lld.exe if missing)
$lldLinkCmd = Get-Command "lld-link.exe" -ErrorAction SilentlyContinue
if (-not $lldLinkCmd -and $ndkLlvmBin) {
    $ldLld = Join-Path $ndkLlvmBin "ld.lld.exe"
    if (Test-Path $ldLld) {
        $shimDir = Join-Path $repoRoot "blood-shim"
        $shimExe = Join-Path $shimDir "lld-link.exe"
        if (-not (Test-Path $shimExe)) {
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

$hasMsvcLib = ($libParts | Where-Object { $_ -match 'VC\\Tools\\MSVC\\.+\\lib\\x64' }).Count -gt 0
if (-not $hasMsvcLib) {
    $vsBasePaths = @(
        "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools",
        "C:\Program Files\Microsoft Visual Studio\2022\Enterprise",
        "C:\Program Files\Microsoft Visual Studio\2022\Professional",
        "C:\Program Files\Microsoft Visual Studio\2022\Community",
        "C:\Program Files\Microsoft Visual Studio\18\Enterprise",
        "C:\Program Files\Microsoft Visual Studio\18\Professional",
        "C:\Program Files\Microsoft Visual Studio\18\Community",
        "C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools"
    )
    foreach ($vsBase in $vsBasePaths) {
        $msvcRoot = Join-Path $vsBase "VC\Tools\MSVC"
        if (Test-Path $msvcRoot) {
            $msvcLib = Get-ChildItem -Path $msvcRoot -Directory -ErrorAction SilentlyContinue |
                Sort-Object Name -Descending |
                ForEach-Object {
                    $candidate = Join-Path $_.FullName "lib\x64"
                    if (Test-Path $candidate) { $candidate }
                } | Select-Object -First 1
            if ($msvcLib) {
                $libParts.Add($msvcLib)
                break
            }
        }
    }
}

$hasWinKitsUm = ($libParts | Where-Object { $_ -match 'Windows Kits\\10\\Lib\\.+\\um\\x64' }).Count -gt 0
$hasWinKitsUcrt = ($libParts | Where-Object { $_ -match 'Windows Kits\\10\\Lib\\.+\\ucrt\\x64' }).Count -gt 0
if (-not ($hasWinKitsUm -and $hasWinKitsUcrt)) {
    $kitsLibRoot = "C:\Program Files (x86)\Windows Kits\10\Lib"
    if (Test-Path $kitsLibRoot) {
        $latestKit = Get-ChildItem -Path $kitsLibRoot -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending |
            Where-Object {
                (Test-Path (Join-Path $_.FullName "um\x64")) -and
                (Test-Path (Join-Path $_.FullName "ucrt\x64"))
            } | Select-Object -First 1
        if ($latestKit) {
            if (-not $hasWinKitsUm) { $libParts.Add((Join-Path $latestKit.FullName "um\x64")) }
            if (-not $hasWinKitsUcrt) { $libParts.Add((Join-Path $latestKit.FullName "ucrt\x64")) }
        }
    }
}

if ($libParts.Count -gt 0) {
    $env:LIB = ($libParts | Select-Object -Unique) -join ";"
}

& $bloodExe @args
exit $LASTEXITCODE
