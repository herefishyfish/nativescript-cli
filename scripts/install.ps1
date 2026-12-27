<#
.SYNOPSIS
Installs the native Blood NativeScript CLI (`ns.exe`) and `tns` / `nativescript` shims on Windows.

.DESCRIPTION
Downloads the matching Windows release archive from GitHub Releases (or installs a local build
from `target\ns.exe` when `-Local` is passed), verifies SHA-256 checksums when `SHA256SUMS.txt`
is present, installs `ns.exe`, `tns.cmd`, and `nativescript.cmd` into `%LOCALAPPDATA%\NativeScript\bin`,
and prints PATH instructions.
#>
[CmdletBinding()]
param(
    [string]$Version = "latest",
    [string]$InstallDir = "",
    [string]$Repo = "",
    [switch]$Local,
    [string]$LocalPath = "",
    [string]$ChecksumFile = "",
    [switch]$AddToPath
)

$ErrorActionPreference = "Stop"

function Resolve-TargetArchive {
    $arch = if ($env:PROCESSOR_ARCHITECTURE -match 'ARM64') { "arm64" } else { "x86_64" }
    return "ns-windows-$arch.zip"
}

function Verify-Sha256IfPresent {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string]$ExpectedName,
        [string]$ChecksumsPath
    )

    if (-not $ChecksumsPath -or -not (Test-Path -LiteralPath $ChecksumsPath)) {
        return
    }

    $lines = Get-Content -LiteralPath $ChecksumsPath -ErrorAction Stop
    $expectedHash = $null
    foreach ($line in $lines) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
        if ($trimmed -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
            $hash = $Matches[1].ToLowerInvariant()
            $name = Split-Path -Leaf $Matches[2].Trim()
            if ($name -ieq $ExpectedName) {
                $expectedHash = $hash
                break
            }
        }
    }

    if (-not $expectedHash) {
        Write-Warning "Checksum file '$ChecksumsPath' has no entry for '$ExpectedName'; skipping checksum verification."
        return
    }

    $actualHash = (Get-FileHash -LiteralPath $FilePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
        throw "SHA-256 mismatch for '$ExpectedName'. Expected $expectedHash, got $actualHash."
    }
    Write-Host "Verified SHA-256 for $ExpectedName ($actualHash)"
}

if (-not $InstallDir) {
    $InstallDir = if ($env:NS_INSTALL_DIR) {
        $env:NS_INSTALL_DIR
    } else {
        Join-Path $env:LOCALAPPDATA "NativeScript\bin"
    }
}

if (-not $Repo) {
    $Repo = if ($env:NS_RELEASE_REPO) {
        $env:NS_RELEASE_REPO
    } else {
        "NativeScript/nativescript-cli"
    }
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("ns-install-" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $tmpRoot | Out-Null

try {
    $sourceBinary = $null

    if ($Local) {
        $candidate = if ($LocalPath) {
            $LocalPath
        } else {
            Join-Path $repoRoot "target\ns.exe"
        }
        if (-not (Test-Path -LiteralPath $candidate)) {
            throw "Local binary or archive not found at '$candidate'. Build it first with '.\scripts\build.ps1 -Release'."
        }

        $resolvedLocal = (Resolve-Path -LiteralPath $candidate).Path
        $localChecksums = if ($ChecksumFile) {
            $ChecksumFile
        } else {
            $adjacent = Join-Path (Split-Path -Parent $resolvedLocal) "SHA256SUMS.txt"
            if (Test-Path -LiteralPath $adjacent) { $adjacent } else { "" }
        }

        Verify-Sha256IfPresent -FilePath $resolvedLocal -ExpectedName (Split-Path -Leaf $resolvedLocal) -ChecksumsPath $localChecksums

        if ($resolvedLocal.EndsWith(".zip", [System.StringComparison]::OrdinalIgnoreCase)) {
            $extractDir = Join-Path $tmpRoot "extract"
            Expand-Archive -Path $resolvedLocal -DestinationPath $extractDir -Force
            $foundExe = Get-ChildItem -Path $extractDir -Recurse -Filter "ns.exe" | Select-Object -First 1
            if (-not $foundExe) {
                throw "Archive '$resolvedLocal' does not contain ns.exe."
            }
            $sourceBinary = $foundExe.FullName
        } else {
            $sourceBinary = $resolvedLocal
        }
    } else {
        $archive = Resolve-TargetArchive
        $baseUrl = if ($Version -eq "latest") {
            "https://github.com/$Repo/releases/latest/download"
        } else {
            $tag = if ($Version.StartsWith("v")) { $Version } else { "v$Version" }
            "https://github.com/$Repo/releases/download/$tag"
        }

        $archiveUrl = "$baseUrl/$archive"
        $checksumUrl = "$baseUrl/SHA256SUMS.txt"
        $archivePath = Join-Path $tmpRoot $archive
        $checksumPath = Join-Path $tmpRoot "SHA256SUMS.txt"

        Write-Host "Downloading $archiveUrl ..."
        Invoke-WebRequest -Uri $archiveUrl -OutFile $archivePath -UseBasicParsing

        try {
            Invoke-WebRequest -Uri $checksumUrl -OutFile $checksumPath -UseBasicParsing -ErrorAction Stop
        } catch {
            Write-Warning "Could not download SHA256SUMS.txt from $checksumUrl; continuing without checksum verification."
            $checksumPath = ""
        }

        Verify-Sha256IfPresent -FilePath $archivePath -ExpectedName $archive -ChecksumsPath $checksumPath

        $extractDir = Join-Path $tmpRoot "extract"
        Expand-Archive -Path $archivePath -DestinationPath $extractDir -Force
        $foundExe = Get-ChildItem -Path $extractDir -Recurse -Filter "ns.exe" | Select-Object -First 1
        if (-not $foundExe) {
            throw "Downloaded archive '$archive' does not contain ns.exe."
        }
        $sourceBinary = $foundExe.FullName
    }

    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

    $destExe = Join-Path $InstallDir "ns.exe"
    $stagedExe = Join-Path $InstallDir ("ns.exe.tmp." + [System.Guid]::NewGuid().ToString("N"))
    Copy-Item -LiteralPath $sourceBinary -Destination $stagedExe -Force
    Move-Item -LiteralPath $stagedExe -Destination $destExe -Force

    $shimContent = "@echo off`r`n`"%~dp0ns.exe`" %*`r`n"
    foreach ($shimName in @("tns.cmd", "nativescript.cmd")) {
        $shimPath = Join-Path $InstallDir $shimName
        [System.IO.File]::WriteAllText($shimPath, $shimContent, [System.Text.Encoding]::ASCII)
    }

    Write-Host ""
    Write-Host "Installed NativeScript CLI to: $InstallDir"
    Write-Host "  - $destExe"
    Write-Host "  - $(Join-Path $InstallDir 'tns.cmd')"
    Write-Host "  - $(Join-Path $InstallDir 'nativescript.cmd')"

    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $pathEntries = @()
    if ($userPath) {
        $pathEntries = $userPath -split ';' | Where-Object { $_ }
    }
    $alreadyInPath = ($pathEntries | Where-Object { $_.TrimEnd('\') -ieq $InstallDir.TrimEnd('\') }).Count -gt 0

    if ($AddToPath -and -not $alreadyInPath) {
        $newPath = if ($userPath) { "$InstallDir;$userPath" } else { $InstallDir }
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
        $env:PATH = "$InstallDir;$env:PATH"
        Write-Host ""
        Write-Host "Added '$InstallDir' to your User PATH. Restart other terminals to pick up the change."
    } elseif (-not $alreadyInPath) {
        Write-Host ""
        Write-Host "Add '$InstallDir' to your PATH to invoke 'ns', 'tns', and 'nativescript' globally:"
        Write-Host "  Current session: `$env:PATH = `"$InstallDir;`$env:PATH`""
        Write-Host "  Persist for user: [Environment]::SetEnvironmentVariable('Path', `"$InstallDir;`" + [Environment]::GetEnvironmentVariable('Path', 'User'), 'User')"
    } else {
        Write-Host ""
        Write-Host "'$InstallDir' is already on your User PATH."
    }
} finally {
    if (Test-Path -LiteralPath $tmpRoot) {
        Remove-Item -LiteralPath $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
