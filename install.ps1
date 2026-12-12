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

function Test-BiliDll([string]$Path) {
  if (-not (Test-Path $Path)) { return $false }
  try {
    $s = [IO.File]::ReadAllText($Path, [Text.Encoding]::Unicode)
    if ($s.Contains("BiliTweak") -or $s.Contains("BiliEnhance")) { return $true }
  } catch {}
  try {
    $s = [IO.File]::ReadAllText($Path, [Text.Encoding]::ASCII)
    return $s.Contains("BiliTweak") -or $s.Contains("BiliEnhance")
  } catch { return $false }
}

function Get-BackupDecision([bool]$BakExists, [bool]$DllExists, [bool]$DllIsOurs, [bool]$SameContent) {
  if ($DllExists -and -not $DllIsOurs) {
    if ($BakExists) { if ($SameContent) { return 'keep' } else { return 'conflict' } }
    return 'backup'
  }
  if ($BakExists) { return 'keep' }
  return 'none'
}

function Test-BundledPatchMatches([string]$BundledStampPath, [string]$InstalledAsarPath) {
  $result = [pscustomobject]@{ Ok = $false; Reason = ''; BundledSize = $null; BundledFileTime = $null; InstalledSize = $null; InstalledFileTime = $null }
  if (-not (Test-Path -LiteralPath $BundledStampPath)) { $result.Reason = 'bundled stamp.bin missing'; return $result }
  if (-not (Test-Path -LiteralPath $InstalledAsarPath)) { $result.Reason = 'installed app.asar missing'; return $result }
  $bytes = [IO.File]::ReadAllBytes($BundledStampPath)
  if ($bytes.Length -ne 16) { $result.Reason = 'bundled stamp.bin is not 16 bytes'; return $result }
  $fi = [IO.FileInfo]$InstalledAsarPath
  $result.BundledSize = [BitConverter]::ToUInt64($bytes, 0)
  $result.BundledFileTime = [BitConverter]::ToUInt64($bytes, 8)
  $result.InstalledSize = [uint64]$fi.Length
  $result.InstalledFileTime = [uint64]$fi.LastWriteTimeUtc.ToFileTimeUtc()
  $result.Ok = ($result.BundledSize -eq $result.InstalledSize -and $result.BundledFileTime -eq $result.InstalledFileTime)
  if (-not $result.Ok) { $result.Reason = 'bundled patch built for a different client version' }
  return $result
}

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  Write-Host "[install] building patched asar -> $patch"
  & $node.Source (Join-Path $root "tools\asar-patch.js") --src $asar --out $patch
  if ($LASTEXITCODE -ne 0) { throw "asar-patch.js failed" }
} else {
  $fallback = Join-Path $root "dist\app.patch.asar"
  $bundledStamp = Join-Path $root "dist\stamp.bin"
  if (-not (Test-Path -LiteralPath $fallback)) { throw "node not found and dist\app.patch.asar missing; install Node.js or run build.ps1 -Asar" }
  $stampCheck = Test-BundledPatchMatches -BundledStampPath $bundledStamp -InstalledAsarPath $asar
  if (-not $stampCheck.Ok) {
    throw ("node not found; prebuilt patch rejected ({0}). Bundled={1}/{2} installed={3}/{4}. Install Node.js or run build.ps1 -Asar against the installed client." -f `
      $stampCheck.Reason, $stampCheck.BundledSize, $stampCheck.BundledFileTime, $stampCheck.InstalledSize, $stampCheck.InstalledFileTime)
  }
  Write-Host "[install] node not found; using verified prebuilt dist\app.patch.asar"
  Copy-Item -LiteralPath $fallback -Destination $patch -Force
  Copy-Item -LiteralPath $bundledStamp -Destination (Join-Path $DataDir "stamp.bin") -Force
}

$dll = Join-Path $root "dist\version.dll"
if (-not (Test-Path $dll)) { throw "version.dll not built; run build.ps1 first" }

$targetDll = Join-Path $InstallDir "version.dll"
$targetBak = "$targetDll.bak"

$bakExists = Test-Path -LiteralPath $targetBak
if ($bakExists -and (Test-BiliDll $targetBak)) {
  Remove-Item -LiteralPath $targetBak -Force
  Write-Host "[install] discarded stale backup created from this mod"
  $bakExists = $false
}
$dllExists = Test-Path -LiteralPath $targetDll
$dllIsOurs = $dllExists -and (Test-BiliDll $targetDll)
$sameContent = $false
if ($dllExists -and -not $dllIsOurs -and $bakExists) {
  $sameContent = (Get-FileHash -LiteralPath $targetDll -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $targetBak -Algorithm SHA256).Hash
}
$decision = Get-BackupDecision -BakExists $bakExists -DllExists $dllExists -DllIsOurs $dllIsOurs -SameContent $sameContent
switch ($decision) {
  'conflict' { throw "existing version.dll.bak differs from the current foreign version.dll; refusing to overwrite the preserved backup. Move or delete one of them and re-run." }
  'backup' { Copy-Item -LiteralPath $targetDll -Destination $targetBak -Force; Write-Host "[install] foreign version.dll backed up to version.dll.bak" }
  'keep' { Write-Host "[install] keeping existing foreign version.dll.bak" }
}
Copy-Item -LiteralPath $dll -Destination $targetDll -Force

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
