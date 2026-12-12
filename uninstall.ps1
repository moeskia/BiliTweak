#requires -Version 5.1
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
$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new()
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

$exeName = [string][char]0x54D4 + [char]0x54E9 + [char]0x54D4 + [char]0x54E9 + ".exe"
$exe = Join-Path $InstallDir $exeName
if (Test-Path -LiteralPath $exe) { Get-Process | Where-Object { $_.Path -eq $exe } | Stop-Process -Force }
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

function Get-RestoreDecision([bool]$DllExists, [bool]$DllIsOurs, [bool]$BakExists) {
  if ($DllExists -and -not $DllIsOurs) { if ($BakExists) { return 'foreign-keep-bak' } else { return 'foreign' } }
  if ($DllExists) { if ($BakExists) { return 'remove-restore' } else { return 'remove' } }
  if ($BakExists) { return 'restore' }
  return 'none'
}

function Test-TreeHasReparsePoint([string]$Path) {
  $stack = [System.Collections.Generic.Stack[string]]::new()
  $stack.Push($Path)
  while ($stack.Count -gt 0) {
    $di = [System.IO.DirectoryInfo]::new($stack.Pop())
    if ($di.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { return $true }
    foreach ($child in $di.EnumerateFileSystemInfos()) {
      if ($child.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { return $true }
      if ($child -is [System.IO.DirectoryInfo]) { $stack.Push($child.FullName) }
    }
  }
  return $false
}

function Remove-BiliTweakDataDir([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $full = [IO.Path]::GetFullPath($Path)
  if (Test-TreeHasReparsePoint $full) {
    throw "refusing to recursively delete '$full' because it contains a reparse point/junction"
  }
  Remove-Item -LiteralPath $full -Recurse -Force
  Write-Host "[uninstall] removed $full"
}

$dll = Join-Path $InstallDir "version.dll"
$bak = "$dll.bak"

$bakExists = Test-Path -LiteralPath $bak
if ($bakExists -and (Test-BiliDll $bak)) {
  Remove-Item -LiteralPath $bak -Force
  Write-Host "[uninstall] discarded stale backup created from this mod"
  $bakExists = $false
}
$dllExists = Test-Path -LiteralPath $dll
$dllIsOurs = $dllExists -and (Test-BiliDll $dll)
$decision = Get-RestoreDecision -DllExists $dllExists -DllIsOurs $dllIsOurs -BakExists $bakExists
switch ($decision) {
  'foreign-keep-bak' { Write-Host "[uninstall] install-dir version.dll is not BiliTweak; leaving it untouched; preserved backup kept at $bak" }
  'foreign' { Write-Host "[uninstall] install-dir version.dll is not BiliTweak; leaving it untouched" }
  'remove-restore' { Remove-Item -LiteralPath $dll -Force; Write-Host "[uninstall] removed $dll"; Move-Item -LiteralPath $bak -Destination $dll -Force; Write-Host "[uninstall] restored version.dll.bak" }
  'remove' { Remove-Item -LiteralPath $dll -Force; Write-Host "[uninstall] removed $dll" }
  'restore' { Move-Item -LiteralPath $bak -Destination $dll -Force; Write-Host "[uninstall] restored version.dll.bak" }
}

foreach ($dir in @($DataDir, (Join-Path $env:LOCALAPPDATA "BiliEnhance"))) {
  Remove-BiliTweakDataDir $dir
}
Write-Host "[uninstall] done; the client now uses its original app.asar"
pause
