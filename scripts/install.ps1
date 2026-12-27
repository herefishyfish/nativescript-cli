<#
.SYNOPSIS
Installs the native Blood NativeScript CLI (`ns.exe`) and `tns` / `nativescript` shims on Windows.

.DESCRIPTION
Downloads the matching Windows release archive from GitHub Releases (or installs a local build
from `target\ns.exe` when `-Local` is passed), enforces TLS 1.2+ and HTTPS-only redirects,
resolves `latest` to a concrete release tag before downloading, verifies SHA-256 checksums
fail-closed against `SHA256SUMS.txt`, validates zip entries against Zip-Slip before extraction,
installs `ns.exe`, `tns.cmd`, and `nativescript.cmd` into `%LOCALAPPDATA%\NativeScript\bin`,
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

# Enforce TLS 1.2+ on Windows PowerShell 5.1 (.NET Framework defaults can allow older protocols).
if ($PSVersionTable.PSEdition -ne 'Core') {
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
    } catch {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    }
}

$RepoPattern = '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'
$VersionPattern = '^(latest|v?[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.]+)?)$'
$ExactTagPattern = '^v?[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.]+)?$'

function Resolve-TargetArchive {
    $arch = if ($env:PROCESSOR_ARCHITECTURE -match 'ARM64') { "arm64" } else { "x86_64" }
    return "ns-windows-$arch.zip"
}

function Assert-ValidReleaseInputs {
    param(
        [Parameter(Mandatory = $true)][string]$RepoValue,
        [Parameter(Mandatory = $true)][string]$VersionValue
    )

    if ($RepoValue -cnotmatch $RepoPattern) {
        throw "Invalid repository '$RepoValue'. Expected 'owner/repo' matching $RepoPattern."
    }
    $repoParts = $RepoValue.Split('/')
    if ($repoParts.Length -ne 2 -or $repoParts[0] -eq '.' -or $repoParts[0] -eq '..' -or $repoParts[1] -eq '.' -or $repoParts[1] -eq '..') {
        throw "Invalid repository '$RepoValue'. Owner and repository segments must not be '.' or '..'."
    }
    if ($VersionValue -cnotmatch $VersionPattern) {
        throw "Invalid version '$VersionValue'. Expected 'latest' or a semantic version matching $VersionPattern."
    }
}

function Resolve-LatestReleaseTag {
    param(
        [Parameter(Mandatory = $true)][string]$RepoValue,
        [int]$MaxRedirects = 5
    )

    $currentUri = [System.Uri]"https://github.com/$RepoValue/releases/latest"
    for ($hop = 0; $hop -le $MaxRedirects; $hop++) {
        $req = [System.Net.HttpWebRequest]::Create($currentUri)
        $req.Method = "HEAD"
        $req.AllowAutoRedirect = $false
        $req.UserAgent = "nativescript-cli-installer"
        $req.Timeout = 60000
        $req.ReadWriteTimeout = 60000

        $resp = $null
        try {
            try {
                $resp = [System.Net.HttpWebResponse]$req.GetResponse()
            } catch [System.Net.WebException] {
                if ($_.Exception.Response -is [System.Net.HttpWebResponse]) {
                    $resp = [System.Net.HttpWebResponse]$_.Exception.Response
                } else {
                    throw
                }
            }

            $status = [int]$resp.StatusCode
            if ($status -eq 301 -or $status -eq 302 -or $status -eq 303 -or $status -eq 307 -or $status -eq 308) {
                $location = $resp.Headers["Location"]
                $resp.Close()
                $resp = $null
                if (-not $location) {
                    throw "Redirect ($status) without Location header while resolving latest release for '$RepoValue'."
                }
                if ($hop -ge $MaxRedirects) {
                    throw "Too many redirects (>$MaxRedirects) while resolving latest release for '$RepoValue'."
                }
                $nextUri = New-Object System.Uri($currentUri, $location)
                if ($nextUri.Scheme -ine 'https') {
                    throw "Refusing insecure redirect from '$currentUri' to '$nextUri' (HTTPS required)."
                }
                if ($nextUri.AbsolutePath -match '/releases/tag/([^/]+)/?$') {
                    $rawTag = [System.Uri]::UnescapeDataString($Matches[1])
                    if ($rawTag -cnotmatch $ExactTagPattern) {
                        throw "Resolved release tag '$rawTag' does not match expected semantic version format."
                    }
                    return $rawTag
                }
                $currentUri = $nextUri
                continue
            }

            throw "Expected redirect when resolving latest release for '$RepoValue', received HTTP $status at '$currentUri'."
        } finally {
            if ($resp) { $resp.Close() }
        }
    }

    throw "Too many redirects while resolving latest release for '$RepoValue'."
}

function Invoke-HttpsDownload {
    param(
        [Parameter(Mandatory = $true)][string]$Uri,
        [Parameter(Mandatory = $true)][string]$OutFile,
        [int]$MaxRedirects = 5
    )

    $currentUri = [System.Uri]$Uri
    if ($currentUri.Scheme -ine 'https') {
        throw "Refusing non-HTTPS download URL: '$Uri'"
    }

    for ($hop = 0; $hop -le $MaxRedirects; $hop++) {
        $req = [System.Net.HttpWebRequest]::Create($currentUri)
        $req.Method = "GET"
        $req.AllowAutoRedirect = $false
        $req.UserAgent = "nativescript-cli-installer"
        $req.Timeout = 60000
        $req.ReadWriteTimeout = 120000

        $resp = $null
        try {
            try {
                $resp = [System.Net.HttpWebResponse]$req.GetResponse()
            } catch [System.Net.WebException] {
                if ($_.Exception.Response -is [System.Net.HttpWebResponse]) {
                    $resp = [System.Net.HttpWebResponse]$_.Exception.Response
                } else {
                    throw
                }
            }

            $status = [int]$resp.StatusCode
            if ($status -eq 301 -or $status -eq 302 -or $status -eq 303 -or $status -eq 307 -or $status -eq 308) {
                $location = $resp.Headers["Location"]
                $resp.Close()
                $resp = $null
                if (-not $location) {
                    throw "Redirect ($status) without Location header while downloading '$currentUri'."
                }
                if ($hop -ge $MaxRedirects) {
                    throw "Too many redirects (>$MaxRedirects) while downloading '$Uri'."
                }
                $nextUri = New-Object System.Uri($currentUri, $location)
                if ($nextUri.Scheme -ine 'https') {
                    throw "Refusing insecure redirect from '$currentUri' to '$nextUri' (HTTPS required)."
                }
                $currentUri = $nextUri
                continue
            }

            if ($status -ne 200) {
                throw "HTTP $status downloading '$currentUri'."
            }
            if ($resp.ResponseUri.Scheme -ine 'https') {
                throw "Refusing non-HTTPS final response URI '$($resp.ResponseUri)'."
            }

            $inStream = $null
            $outStream = $null
            try {
                $inStream = $resp.GetResponseStream()
                $outStream = [System.IO.File]::Create($OutFile)
                $inStream.CopyTo($outStream)
                $outStream.Flush()
            } catch {
                if ($outStream) { $outStream.Dispose(); $outStream = $null }
                if (Test-Path -LiteralPath $OutFile) {
                    Remove-Item -LiteralPath $OutFile -Force -ErrorAction SilentlyContinue
                }
                throw
            } finally {
                if ($outStream) { $outStream.Dispose() }
                if ($inStream) { $inStream.Dispose() }
            }
            return
        } finally {
            if ($resp) { $resp.Close() }
        }
    }

    throw "Too many redirects while downloading '$Uri'."
}

function Expand-ZipArchiveSafe {
    param(
        [Parameter(Mandatory = $true)][string]$ZipPath,
        [Parameter(Mandatory = $true)][string]$DestinationDir
    )

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    New-Item -ItemType Directory -Force -Path $DestinationDir | Out-Null

    $destFull = [System.IO.Path]::GetFullPath($DestinationDir)
    $sep = [System.IO.Path]::DirectorySeparatorChar
    $destPrefix = if ($destFull.EndsWith([string]$sep)) { $destFull } else { $destFull + $sep }

    $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        foreach ($entry in $zip.Entries) {
            $entryName = $entry.FullName
            if (-not $entryName) { continue }
            if ([System.IO.Path]::IsPathRooted($entryName) -or ($entryName -match '^[A-Za-z]:') -or ($entryName -match '(^|[\\/])\.\.([\\/]|$)')) {
                throw "Refusing to extract archive '$ZipPath': unsafe zip entry '$entryName' (Zip-Slip protection)."
            }
            $normalizedEntry = $entryName.Replace('/', [string]$sep)
            $targetPath = [System.IO.Path]::GetFullPath((Join-Path $destFull $normalizedEntry))
            $isDirEntry = $entryName.EndsWith('/') -or $entryName.EndsWith('\')
            $inside = $targetPath.StartsWith($destPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or ($isDirEntry -and $targetPath.Equals($destFull, [System.StringComparison]::OrdinalIgnoreCase))
            if (-not $inside) {
                throw "Refusing to extract archive '$ZipPath': entry '$entryName' escapes destination directory '$destFull' (Zip-Slip protection)."
            }
        }
    } finally {
        $zip.Dispose()
    }

    Expand-Archive -LiteralPath $ZipPath -DestinationPath $DestinationDir -Force
}

function Verify-Sha256 {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string]$ExpectedName,
        [Parameter(Mandatory = $true)][string]$ChecksumsPath
    )

    if (-not $ChecksumsPath -or -not (Test-Path -LiteralPath $ChecksumsPath)) {
        throw "Required SHA-256 checksum file not found: '$ChecksumsPath'."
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
        throw "Checksum file '$ChecksumsPath' has no SHA-256 entry for '$ExpectedName'."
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
$stagedExe = $null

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

        if ($ChecksumFile -or $localChecksums) {
            Verify-Sha256 -FilePath $resolvedLocal -ExpectedName (Split-Path -Leaf $resolvedLocal) -ChecksumsPath $localChecksums
        }

        if ($resolvedLocal.EndsWith(".zip", [System.StringComparison]::OrdinalIgnoreCase)) {
            $extractDir = Join-Path $tmpRoot "extract"
            Expand-ZipArchiveSafe -ZipPath $resolvedLocal -DestinationDir $extractDir
            $foundExe = Get-ChildItem -Path $extractDir -Recurse -Filter "ns.exe" | Select-Object -First 1
            if (-not $foundExe) {
                throw "Archive '$resolvedLocal' does not contain ns.exe."
            }
            $sourceBinary = $foundExe.FullName
        } else {
            $sourceBinary = $resolvedLocal
        }
    } else {
        Assert-ValidReleaseInputs -RepoValue $Repo -VersionValue $Version

        $archive = Resolve-TargetArchive
        $tag = if ($Version -eq "latest") {
            $resolved = Resolve-LatestReleaseTag -RepoValue $Repo -MaxRedirects 5
            Write-Host "Resolved latest release tag: $resolved"
            $resolved
        } else {
            if ($Version.StartsWith("v")) { $Version } else { "v$Version" }
        }
        $baseUrl = "https://github.com/$Repo/releases/download/$tag"

        $archiveUrl = "$baseUrl/$archive"
        $checksumUrl = "$baseUrl/SHA256SUMS.txt"
        $archivePath = Join-Path $tmpRoot $archive
        $checksumPath = Join-Path $tmpRoot "SHA256SUMS.txt"

        Write-Host "Downloading $archiveUrl ..."
        Invoke-HttpsDownload -Uri $archiveUrl -OutFile $archivePath -MaxRedirects 5

        Write-Host "Downloading $checksumUrl ..."
        Invoke-HttpsDownload -Uri $checksumUrl -OutFile $checksumPath -MaxRedirects 5

        Verify-Sha256 -FilePath $archivePath -ExpectedName $archive -ChecksumsPath $checksumPath

        $extractDir = Join-Path $tmpRoot "extract"
        Expand-ZipArchiveSafe -ZipPath $archivePath -DestinationDir $extractDir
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
    $stagedExe = $null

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
    if ($stagedExe -and (Test-Path -LiteralPath $stagedExe)) {
        Remove-Item -LiteralPath $stagedExe -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $tmpRoot) {
        Remove-Item -LiteralPath $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
