#requires -Version 7.0
<#
  build.ps1 — compile version.dll and (optionally) rebuild the patched app.asar.

  Examples:
    pwsh -File build.ps1
    pwsh -File build.ps1 -Asar "C:\Program Files\bilibili\resources\app.asar"
#>
param(
  [string]$Asar = "",
  [string]$Gpp = ""
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$dist = Join-Path $root "dist"
New-Item -ItemType Directory -Force $dist | Out-Null

if (-not $Gpp) {
  $cmd = Get-Command g++ -ErrorAction SilentlyContinue
  if ($cmd) { $Gpp = $cmd.Source }
  elseif (Test-Path "D:\DevTools\msys64\mingw64\bin\g++.exe") { $Gpp = "D:\DevTools\msys64\mingw64\bin\g++.exe" }
}
if (-not $Gpp -or -not (Test-Path $Gpp)) { throw "g++ (x86_64) not found; pass -Gpp <path>" }
$target = & $Gpp -dumpmachine
if ($LASTEXITCODE -ne 0 -or $target -notmatch '^x86_64-') { throw "g++ must target x86_64, got: $target" }

Write-Host "[build] compiling version.dll with $Gpp"
& $Gpp -O2 -shared -static-libgcc -static-libstdc++ `
  -o (Join-Path $dist "version.dll") `
  (Join-Path $root "src\dll\version_proxy.cpp") `
  (Join-Path $root "src\dll\version.def")
if ($LASTEXITCODE -ne 0) { throw "g++ failed with exit code $LASTEXITCODE" }

if ($Asar) {
  if (-not (Test-Path $Asar)) { throw "asar not found: $Asar" }
  Write-Host "[build] patching $Asar"
  & node (Join-Path $root "tools\asar-patch.js") --src $Asar --out (Join-Path $dist "app.patch.asar")
  if ($LASTEXITCODE -ne 0) { throw "asar-patch.js failed" }
}

Get-ChildItem $dist | Select-Object Length, Name | Format-Table -Auto | Out-String | Write-Host
Write-Host "[build] done"
