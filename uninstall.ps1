#requires -Version 7.0
<#
  uninstall.ps1 — remove the version.dll BiliTweak loader.
  The client's own files were never modified, only the extra DLL is removed.
#>
param(
  [string]$InstallDir = "C:\Program Files\bilibili",
  [string]$DataDir = "",
  [switch]$NoElevate
)

$ErrorActionPreference = "Stop"
trap { Write-Host $_ -ForegroundColor Red; pause; exit 1 }
if (-not $DataDir) { $DataDir = Join-Path $env:LOCALAPPDATA "BiliTweak" }

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$isAdmin = (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  if ($NoElevate) { throw "administrator rights are required" }
  $argLine = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -InstallDir "{1}" -DataDir "{2}" -NoElevate' -f `
    $PSCommandPath, $InstallDir, $DataDir
  Start-Process -FilePath (Get-Process -Id $PID).Path -Verb RunAs -ArgumentList $argLine
  return
}

$exe = Get-ChildItem -LiteralPath $InstallDir -Filter *.exe -File -ErrorAction SilentlyContinue |
  Where-Object { (Test-Path (Join-Path $_.DirectoryName "resources\app.asar")) -and $_.BaseName -notmatch "^unins" } |
  Select-Object -First 1 -ExpandProperty FullName
if ($exe) { Get-Process | Where-Object { $_.Path -eq $exe } | Stop-Process -Force }
Start-Sleep -Seconds 2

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

$dll = Join-Path $InstallDir "version.dll"
$bak = "$dll.bak"
$restore = $false
if (Test-Path $bak) {
  if (Test-BiliDll $bak) {
    Remove-Item $bak -Force
    Write-Host "[uninstall] discarded stale backup created from this mod"
  } else {
    $restore = $true
  }
}
if (Test-Path $dll) { Remove-Item $dll -Force; Write-Host "[uninstall] removed $dll" }
if ($restore) { Move-Item $bak $dll -Force; Write-Host "[uninstall] restored version.dll.bak" }

foreach ($dir in @($DataDir, (Join-Path $env:LOCALAPPDATA "BiliEnhance"))) {
  if (Test-Path $dir) {
    Remove-Item $dir -Recurse -Force
    Write-Host "[uninstall] removed $dir"
  }
}
Write-Host "[uninstall] done; the client now uses its original app.asar"
pause
