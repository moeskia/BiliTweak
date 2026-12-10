#requires -Version 5.1
<#
  install.ps1 - install the version.dll BiliTweak loader for the Bilibili PC client.

  What it does:
    1. rebuilds resources\app.asar into %LOCALAPPDATA%\BiliTweak\app.patch.asar
       (with /main/tweak-boot.js + /main/tweak-inject.js, and a one-line
        require() prepended to /index.js and /main/index.js)
    2. writes %LOCALAPPDATA%\BiliTweak\stamp.bin (size + FILETIME of the installed asar)
    3. copies version.dll into the application directory

  The original app.asar is never modified. After an app update the fingerprint no
  longer matches, the loader falls back to the stock archive, and ads come back:
  simply run this script again.

  Examples:
    powershell -File install.ps1
    pwsh -File install.ps1 -InstallDir "D:\apps\bilibili"
#>
param(
  [string]$InstallDir = "C:\Program Files\bilibili",
  [string]$DataDir = "",
  [switch]$NoElevate
)

$ErrorActionPreference = "Stop"
# Windows PowerShell 5.1 reads BOM-less scripts using the system ANSI codepage.
$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new()
trap { Write-Host $_ -ForegroundColor Red; pause; exit 1 }
$root = $PSScriptRoot

if (-not $DataDir) { $DataDir = Join-Path $env:LOCALAPPDATA "BiliTweak" }

function Test-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-Admin)) {
  if (-not $NoElevate) {
    Write-Host "[install] elevating..."
    $argLine = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -InstallDir "{1}" -DataDir "{2}" -NoElevate' -f `
      $PSCommandPath, $InstallDir, $DataDir
    Start-Process -FilePath (Get-Process -Id $PID).Path -Verb RunAs -ArgumentList $argLine
    return
  }
  Write-Host "[install] not elevated; the install directory must already be writable"
}

# Build the Chinese filename from Unicode codepoints: Windows PowerShell 5.1
# otherwise decodes BOM-less scripts as ANSI and can corrupt shortcut targets.
$exeName = [string][char]0x54D4 + [char]0x54E9 + [char]0x54D4 + [char]0x54E9 + ".exe"
$exe = Join-Path $InstallDir $exeName
if (-not (Test-Path -LiteralPath $exe)) { throw "client exe not found: $exe" }
$asar = Join-Path $InstallDir "resources\app.asar"
if (-not (Test-Path -LiteralPath $asar)) { throw "app.asar not found: $asar" }

Write-Host "[install] stopping the client"
Get-Process | Where-Object { $_.Path -eq $exe } | Stop-Process -Force
Start-Sleep -Seconds 2

$legacyDir = Join-Path $env:LOCALAPPDATA "BiliEnhance"
if ((Test-Path $legacyDir) -and -not (Test-Path $DataDir)) {
  Move-Item $legacyDir $DataDir
  Write-Host "[install] moved $legacyDir -> $DataDir"
}
New-Item -ItemType Directory -Force $DataDir | Out-Null         # may live in another user's profile
$patch = Join-Path $DataDir "app.patch.asar"

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  Write-Host "[install] building patched asar -> $patch"
  & $node.Source (Join-Path $root "tools\asar-patch.js") --src $asar --out $patch
  if ($LASTEXITCODE -ne 0) { throw "asar-patch.js failed" }
} else {
  $fallback = Join-Path $root "dist\app.patch.asar"
  if (-not (Test-Path $fallback)) { throw "node not found and dist\app.patch.asar missing; install Node.js or run build.ps1 -Asar" }
  Write-Host "[install] node not found; using prebuilt dist\app.patch.asar"
  Copy-Item $fallback $patch -Force
  # asar-patch.js writes stamp.bin itself; without node, fingerprint the *installed* asar here:
  # uint64 size, uint64 FILETIME (UTC, 100ns since 1601)
  $fi = [IO.FileInfo]$asar
  $stamp = New-Object byte[] 16
  [BitConverter]::GetBytes([uint64]$fi.Length).CopyTo($stamp, 0)
  [BitConverter]::GetBytes([uint64]$fi.LastWriteTimeUtc.ToFileTimeUtc()).CopyTo($stamp, 8)
  [IO.File]::WriteAllBytes((Join-Path $DataDir "stamp.bin"), $stamp)
}

$dll = Join-Path $root "dist\version.dll"
if (-not (Test-Path $dll)) { throw "version.dll not built; run build.ps1 first" }
function Test-BiliDll([string]$Path) {
  if (-not (Test-Path $Path)) { return $false }
  try {
    $s = [IO.File]::ReadAllText($Path, [Text.Encoding]::Unicode)
    # BiliEnhance is the marker of builds before the rename
    if ($s.Contains("BiliTweak") -or $s.Contains("BiliEnhance")) { return $true }
  } catch {}
  try {
    $s = [IO.File]::ReadAllText($Path, [Text.Encoding]::ASCII)
    return $s.Contains("BiliTweak") -or $s.Contains("BiliEnhance")
  } catch { return $false }
}

$targetDll = Join-Path $InstallDir "version.dll"
$targetBak = "$targetDll.bak"
if (Test-Path $targetBak) {
  if (Test-BiliDll $targetBak) {
    Remove-Item $targetBak -Force
  } else {
    Write-Host "[install] keeping existing foreign version.dll.bak"
  }
}
if (Test-Path $targetDll) {
  if (-not (Test-BiliDll $targetDll)) {
    Copy-Item $targetDll $targetBak -Force
    Write-Host "[install] foreign version.dll backed up to version.dll.bak"
  }
}
Copy-Item $dll $targetDll -Force

# Repair shortcuts whose Chinese target was corrupted to question marks.
$shell = New-Object -ComObject WScript.Shell
$shortcutRoots = @(
  [Environment]::GetFolderPath("Desktop"),
  [Environment]::GetFolderPath("CommonDesktopDirectory"),
  [Environment]::GetFolderPath("Programs"),
  [Environment]::GetFolderPath("CommonPrograms")
) | Select-Object -Unique
Get-ChildItem -LiteralPath $shortcutRoots -Filter *.lnk -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
  $shortcut = $shell.CreateShortcut($_.FullName)
  if ($shortcut.TargetPath.StartsWith($InstallDir.TrimEnd("\") + "\", [StringComparison]::OrdinalIgnoreCase) -and
      -not (Test-Path -LiteralPath $shortcut.TargetPath) -and
      [IO.Path]::GetFileName($shortcut.TargetPath) -match "^\?+\.exe$") {
    $shortcut.TargetPath = $exe
    $shortcut.Save()
    Write-Host "[install] repaired shortcut: $($_.FullName)"
  }
}

Write-Host ""
Write-Host "[install] done"
Write-Host "  loader      : $targetDll"
Write-Host "  patched asar: $patch"
Write-Host "  stamp       : $(Join-Path $DataDir 'stamp.bin')"
Write-Host "  logs        : $(Join-Path $DataDir 'dll.log'), $(Join-Path $DataDir 'hook.log')"
Write-Host "Start the client normally; homepage ad slots are filtered at document start."
pause
