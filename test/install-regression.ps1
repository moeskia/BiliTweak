#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$fail = 0

function Check([bool]$Cond, [string]$Msg) {
  if ($Cond) {
    Write-Host ("ok: " + $Msg)
  } else {
    Write-Host ("FAIL: " + $Msg) -ForegroundColor Red
    $script:fail++
  }
}

function Get-ScriptFunction([string]$Path, [string]$Name) {
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$tokens, [ref]$errors)
  if ($errors -and $errors.Count -gt 0) { throw ("parse errors in {0}: {1}" -f $Path, $errors[0].Message) }
  $found = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $Name }, $true)
  if (-not $found -or $found.Count -eq 0) { throw ("function {0} not found in {1}" -f $Name, $Path) }
  return $found[0].Extent.Text
}

function Get-ScriptSwitch([string]$Path, [string]$Marker) {
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$tokens, [ref]$errors)
  if ($errors -and $errors.Count -gt 0) { throw ("parse errors in {0}: {1}" -f $Path, $errors[0].Message) }
  $switches = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.SwitchStatementAst] }, $true)
  foreach ($candidateSwitch in $switches) {
    if ($candidateSwitch.Extent.Text -match $Marker) { return $candidateSwitch.Extent.Text }
  }
  throw ("switch containing '{0}' not found in {1}" -f $Marker, $Path)
}

function Read-TextFile([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  return [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($Path))
}

$installPath = Join-Path $root 'install.ps1'
$uninstallPath = Join-Path $root 'uninstall.ps1'

Invoke-Expression (Get-ScriptFunction $installPath 'Test-BiliDll')
Invoke-Expression (Get-ScriptFunction $installPath 'Get-BackupDecision')
Invoke-Expression (Get-ScriptFunction $installPath 'Test-BundledPatchMatches')
Invoke-Expression (Get-ScriptFunction $uninstallPath 'Get-RestoreDecision')
Invoke-Expression (Get-ScriptFunction $uninstallPath 'Test-TreeHasReparsePoint')
Invoke-Expression (Get-ScriptFunction $uninstallPath 'Remove-BiliTweakDataDir')

$installSwitchBlock = Get-ScriptSwitch $installPath 'conflict'
$uninstallSwitchBlock = Get-ScriptSwitch $uninstallPath 'foreign-keep-bak'

$tmp = Join-Path $env:TEMP ('BiliTweakReg_' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $tmp | Out-Null
try {
  $ours = Join-Path $tmp 'ours.dll'
  [IO.File]::WriteAllBytes($ours, [Text.Encoding]::ASCII.GetBytes("....BiliTweak/version.dll:do-not-restore...."))
  Check (Test-BiliDll $ours) 'Test-BiliDll detects our marker'

  $legacy = Join-Path $tmp 'legacy.dll'
  [IO.File]::WriteAllBytes($legacy, [Text.Encoding]::ASCII.GetBytes("xxxxBiliEnhancexxxx"))
  Check (Test-BiliDll $legacy) 'Test-BiliDll detects legacy BiliEnhance marker'

  $foreign = Join-Path $tmp 'foreign.dll'
  [IO.File]::WriteAllBytes($foreign, [Text.Encoding]::ASCII.GetBytes("MZ plain system dll without any marker"))
  Check (-not (Test-BiliDll $foreign)) 'Test-BiliDll rejects foreign dll'
  Check (-not (Test-BiliDll (Join-Path $tmp 'missing.dll'))) 'Test-BiliDll returns false for missing file'

  Check ((Get-BackupDecision -BakExists $false -DllExists $true -DllIsOurs $false -SameContent $false) -eq 'backup') 'backup: foreign dll, no bak -> backup'
  Check ((Get-BackupDecision -BakExists $true -DllExists $true -DllIsOurs $false -SameContent $false) -eq 'conflict') 'backup: foreign dll + different foreign bak -> conflict (no loss)'
  Check ((Get-BackupDecision -BakExists $true -DllExists $true -DllIsOurs $false -SameContent $true) -eq 'keep') 'backup: foreign dll + identical bak -> keep'
  Check ((Get-BackupDecision -BakExists $true -DllExists $true -DllIsOurs $true -SameContent $false) -eq 'keep') 'backup: our dll + foreign bak -> keep original'
  Check ((Get-BackupDecision -BakExists $false -DllExists $true -DllIsOurs $true -SameContent $false) -eq 'none') 'backup: our dll, no bak -> none'
  Check ((Get-BackupDecision -BakExists $false -DllExists $false -DllIsOurs $false -SameContent $false) -eq 'none') 'backup: no dll no bak -> none'

  Check ((Get-RestoreDecision -DllExists $true -DllIsOurs $true -BakExists $true) -eq 'remove-restore') 'uninstall: our dll + original bak -> remove + restore'
  Check ((Get-RestoreDecision -DllExists $true -DllIsOurs $true -BakExists $false) -eq 'remove') 'uninstall: our dll no bak -> remove'
  Check ((Get-RestoreDecision -DllExists $true -DllIsOurs $false -BakExists $true) -eq 'foreign-keep-bak') 'uninstall: foreign dll + bak -> leave dll, keep bak'
  Check ((Get-RestoreDecision -DllExists $true -DllIsOurs $false -BakExists $false) -eq 'foreign') 'uninstall: foreign dll no bak -> leave untouched'
  Check ((Get-RestoreDecision -DllExists $false -DllIsOurs $false -BakExists $true) -eq 'restore') 'uninstall: no dll + bak -> restore'
  Check ((Get-RestoreDecision -DllExists $false -DllIsOurs $false -BakExists $false) -eq 'none') 'uninstall: nothing -> none (idempotent)'

  $asar = Join-Path $tmp 'app.asar'
  $payload = New-Object byte[] 64
  for ($byteIndex = 0; $byteIndex -lt 64; $byteIndex++) { $payload[$byteIndex] = [byte]$byteIndex }
  [IO.File]::WriteAllBytes($asar, $payload)
  $fi = [IO.FileInfo]$asar
  $stamp = New-Object byte[] 16
  [BitConverter]::GetBytes([uint64]$fi.Length).CopyTo($stamp, 0)
  [BitConverter]::GetBytes([uint64]$fi.LastWriteTimeUtc.ToFileTimeUtc()).CopyTo($stamp, 8)
  $stampPath = Join-Path $tmp 'stamp.bin'
  [IO.File]::WriteAllBytes($stampPath, $stamp)

  Check ((Test-BundledPatchMatches -BundledStampPath $stampPath -InstalledAsarPath $asar).Ok) 'stamp: matching bundled source -> Ok'

  $badSize = [byte[]]$stamp.Clone()
  $badSize[0] = [byte]($badSize[0] -bxor 0xFF)
  $badSizePath = Join-Path $tmp 'stamp_badsize.bin'
  [IO.File]::WriteAllBytes($badSizePath, $badSize)
  Check (-not ((Test-BundledPatchMatches -BundledStampPath $badSizePath -InstalledAsarPath $asar).Ok)) 'stamp: size mismatch -> not Ok'

  $badTime = [byte[]]$stamp.Clone()
  $badTime[8] = [byte]($badTime[8] -bxor 0xFF)
  $badTimePath = Join-Path $tmp 'stamp_badtime.bin'
  [IO.File]::WriteAllBytes($badTimePath, $badTime)
  Check (-not ((Test-BundledPatchMatches -BundledStampPath $badTimePath -InstalledAsarPath $asar).Ok)) 'stamp: filetime mismatch -> not Ok'

  $shortPath = Join-Path $tmp 'stamp_short.bin'
  [IO.File]::WriteAllBytes($shortPath, [byte[]](1, 2, 3))
  Check (-not ((Test-BundledPatchMatches -BundledStampPath $shortPath -InstalledAsarPath $asar).Ok)) 'stamp: short stamp -> not Ok'
  Check (-not ((Test-BundledPatchMatches -BundledStampPath (Join-Path $tmp 'nope.bin') -InstalledAsarPath $asar).Ok)) 'stamp: missing stamp -> not Ok'

  $plainDir = Join-Path $tmp 'plain_data'
  New-Item -ItemType Directory -Force $plainDir | Out-Null
  [IO.File]::WriteAllText((Join-Path $plainDir 'settings.json'), '{}')
  Check (-not (Test-TreeHasReparsePoint $plainDir)) 'safe-delete: plain dir has no reparse point'
  Remove-BiliTweakDataDir $plainDir
  Check (-not (Test-Path -LiteralPath $plainDir)) 'safe-delete: plain dir removed'

  $victim = Join-Path $tmp 'victim'
  New-Item -ItemType Directory -Force $victim | Out-Null
  $victimFile = Join-Path $victim 'keep.txt'
  [IO.File]::WriteAllText($victimFile, 'keep')
  $junctionData = Join-Path $tmp 'junction_data'
  New-Item -ItemType Directory -Force $junctionData | Out-Null
  $link = Join-Path $junctionData 'link'
  $madeJunction = $false
  try { New-Item -ItemType Junction -Path $link -Target $victim -ErrorAction Stop | Out-Null; $madeJunction = $true } catch { Write-Host ('skip: cannot create junction -> ' + $_.Exception.Message) }
  if ($madeJunction) {
    Check (Test-TreeHasReparsePoint $junctionData) 'safe-delete: detects reparse point inside tree'
    $refused = $false
    try { Remove-BiliTweakDataDir $junctionData } catch { $refused = $true }
    Check $refused 'safe-delete: refuses directory containing a junction'
    Check (Test-Path -LiteralPath $victimFile) 'safe-delete: did not touch junction target'
    Check (Test-Path -LiteralPath $junctionData) 'safe-delete: left data dir in place on refusal'
    try { [System.IO.Directory]::Delete($link) } catch {}
  }

  $uninstallDir = Join-Path $tmp 'uninstall_flow'
  New-Item -ItemType Directory -Force $uninstallDir | Out-Null
  $uninstallDll = Join-Path $uninstallDir 'version.dll'
  $uninstallBak = Join-Path $uninstallDir 'version.dll.bak'
  [IO.File]::WriteAllBytes($uninstallDll, [Text.Encoding]::ASCII.GetBytes('....BiliTweak/version.dll:do-not-restore....'))
  [IO.File]::WriteAllBytes($uninstallBak, [Text.Encoding]::ASCII.GetBytes('ORIGINAL-FOREIGN-DLL-CONTENT'))

  $dll = $uninstallDll
  $bak = $uninstallBak
  $dllExists = Test-Path -LiteralPath $dll
  $dllIsOurs = $dllExists -and (Test-BiliDll $dll)
  $bakExists = Test-Path -LiteralPath $bak
  $decision = Get-RestoreDecision -DllExists $dllExists -DllIsOurs $dllIsOurs -BakExists $bakExists
  Check ($decision -eq 'remove-restore') 'integration-uninstall: first decision remove-restore'
  Invoke-Expression $uninstallSwitchBlock
  Check (-not (Test-Path -LiteralPath $bak)) 'integration-uninstall: backup consumed after first run'
  Check ((Read-TextFile $uninstallDll) -eq 'ORIGINAL-FOREIGN-DLL-CONTENT') 'integration-uninstall: original restored after first run'

  $dllExists = Test-Path -LiteralPath $dll
  $dllIsOurs = $dllExists -and (Test-BiliDll $dll)
  $bakExists = Test-Path -LiteralPath $bak
  $decision = Get-RestoreDecision -DllExists $dllExists -DllIsOurs $dllIsOurs -BakExists $bakExists
  Check ($decision -eq 'foreign') 'integration-uninstall: second decision foreign'
  Invoke-Expression $uninstallSwitchBlock
  Check (Test-Path -LiteralPath $uninstallDll) 'integration-uninstall: second run leaves restored dll'
  Check ((Read-TextFile $uninstallDll) -eq 'ORIGINAL-FOREIGN-DLL-CONTENT') 'integration-uninstall: restored content intact after second run'

  $conflictDir = Join-Path $tmp 'conflict_flow'
  New-Item -ItemType Directory -Force $conflictDir | Out-Null
  $conflictDll = Join-Path $conflictDir 'version.dll'
  $conflictBak = Join-Path $conflictDir 'version.dll.bak'
  [IO.File]::WriteAllBytes($conflictDll, [Text.Encoding]::ASCII.GetBytes('CURRENT-FOREIGN-DLL-A'))
  [IO.File]::WriteAllBytes($conflictBak, [Text.Encoding]::ASCII.GetBytes('PRESERVED-ORIGINAL-DLL-B'))
  $targetDll = $conflictDll
  $targetBak = $conflictBak
  $dllExists = Test-Path -LiteralPath $targetDll
  $dllIsOurs = $dllExists -and (Test-BiliDll $targetDll)
  $bakExists = Test-Path -LiteralPath $targetBak
  $sameContent = (Get-FileHash -LiteralPath $targetDll -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $targetBak -Algorithm SHA256).Hash
  $decision = Get-BackupDecision -BakExists $bakExists -DllExists $dllExists -DllIsOurs $dllIsOurs -SameContent $sameContent
  Check ($decision -eq 'conflict') 'integration-install: conflict decision'
  $conflictThrew = $false
  try { Invoke-Expression $installSwitchBlock } catch { $conflictThrew = $true }
  Check $conflictThrew 'integration-install: conflict switch aborts'
  Check ((Read-TextFile $conflictBak) -eq 'PRESERVED-ORIGINAL-DLL-B') 'integration-install: preserved .bak not overwritten'
  Check ((Read-TextFile $conflictDll) -eq 'CURRENT-FOREIGN-DLL-A') 'integration-install: current dll not overwritten'

  $backupDir = Join-Path $tmp 'backup_flow'
  New-Item -ItemType Directory -Force $backupDir | Out-Null
  $backupDll = Join-Path $backupDir 'version.dll'
  $backupBak = Join-Path $backupDir 'version.dll.bak'
  [IO.File]::WriteAllBytes($backupDll, [Text.Encoding]::ASCII.GetBytes('FOREIGN-DLL-TO-BACKUP'))
  $targetDll = $backupDll
  $targetBak = $backupBak
  $dllExists = Test-Path -LiteralPath $targetDll
  $dllIsOurs = $dllExists -and (Test-BiliDll $targetDll)
  $bakExists = Test-Path -LiteralPath $targetBak
  $decision = Get-BackupDecision -BakExists $bakExists -DllExists $dllExists -DllIsOurs $dllIsOurs -SameContent $false
  Check ($decision -eq 'backup') 'integration-install: fresh foreign dll decision backup'
  Invoke-Expression $installSwitchBlock
  Check ((Read-TextFile $backupBak) -eq 'FOREIGN-DLL-TO-BACKUP') 'integration-install: backup written with foreign content'
  Check ((Read-TextFile $backupDll) -eq 'FOREIGN-DLL-TO-BACKUP') 'integration-install: current dll untouched by backup step'
} finally {
  $fullTmp = [IO.Path]::GetFullPath($tmp)
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  if ($fullTmp.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and $fullTmp.Length -gt $tempRoot.Length) {
    Remove-Item -LiteralPath $fullTmp -Recurse -Force -ErrorAction SilentlyContinue
  } else {
    Write-Host ("skip cleanup: {0} is not under the temp root" -f $fullTmp)
  }
}

if ($fail -gt 0) {
  Write-Host ("FAILED install-regression: {0} failure(s)" -f $fail) -ForegroundColor Red
  exit 1
}
Write-Host 'PASS install-regression'
exit 0
