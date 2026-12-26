# Starts ALAQSYBA at sign-in without a window and puts an icon on the desktop. No administrator rights needed.
# Run it by double-clicking "Install ALAQSYBA.cmd". Run it again after moving the folder. Remove: "Uninstall ALAQSYBA.cmd".
param([string]$TaskName = 'ALAQSYBA', [int]$Port = 0, [string]$DesktopDir = [Environment]::GetFolderPath('Desktop'), [switch]$NoOpen, [switch]$Remove, [string]$OldName = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root '.env'
if (-not $Port -and (Test-Path $envFile)) { $m = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*(\d+)' | Select-Object -First 1; if ($m) { $Port = [int]$m.Matches[0].Groups[1].Value } }
if (-not $Port) { $Port = 3000 }
# The site was called Lumen before. Its autostart and icon are replaced; data, keys and settings stay where they are.
if (-not $OldName -and $TaskName -eq 'ALAQSYBA') { $OldName = 'Lumen' }
$icon = Join-Path $DesktopDir ($TaskName + '.lnk')
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) ($TaskName + ' background.lnk')
function Test-Site { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/api/me").StatusCode -eq 200 } catch { $false } }
# Ending the task ends only its hidden console, so the server and its keeper are stopped here, by their own path.
# Another ALAQSYBA, for example one started with npm start, is left alone.
function Stop-Background {
  $paths = @(Join-Path $root 'scripts\background.js')
  foreach ($n in @($TaskName, $OldName) | Where-Object { $_ }) {
    $t = Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
    if ($t -and $t.Actions[0].Arguments -match '"([^"]+\\scripts\\background\.js)"') { $paths += $Matches[1]; Stop-ScheduledTask -TaskName $n }
  }
  $all = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'")
  foreach ($k in $all) {
    if (-not ($paths | Where-Object { $k.CommandLine -and $k.CommandLine.Contains($_) })) { continue }
    Stop-Process -Id $k.ProcessId -Force -ErrorAction SilentlyContinue
    $all | Where-Object { $_.ParentProcessId -eq $k.ProcessId -and $_.CommandLine -like '*server\index.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
}
function New-Link($file, $arguments, $style) {
  $l = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
  $l.TargetPath = "$env:SystemRoot\System32\conhost.exe"; $l.Arguments = $arguments; $l.WorkingDirectory = $root
  $l.IconLocation = (Join-Path $root 'public\icons\alaqsyba.ico'); $l.Description = 'ALAQSYBA'; $l.WindowStyle = $style; $l.Save()
}
# Removes the autostart and icon under the old name, but only if they really belong to this site.
function Remove-OldName {
  if (-not $OldName) { return }
  $t = Get-ScheduledTask -TaskName $OldName -ErrorAction SilentlyContinue
  if ($t -and $t.Actions[0].Arguments -like '*\scripts\background.js*') { Unregister-ScheduledTask -TaskName $OldName -Confirm:$false }
  $shell = New-Object -ComObject WScript.Shell
  foreach ($f in (Join-Path $DesktopDir ($OldName + '.lnk')), (Join-Path ([Environment]::GetFolderPath('Startup')) ($OldName + ' background.lnk'))) {
    if ((Test-Path $f) -and $shell.CreateShortcut($f).Arguments -match '\\scripts\\(open|background)\.js') { Remove-Item $f }
  }
}
if ($Remove) {
  Stop-Background
  Remove-OldName
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
  foreach ($f in $icon, $startup) { if (Test-Path $f) { Remove-Item $f } }
  Write-Host 'ALAQSYBA no longer starts by itself and its icon is removed. Your data folder was not touched.'; return
}
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'Node.js was not found. Install it from https://nodejs.org and run this again.' }
if (-not (Test-Path (Join-Path $root 'node_modules\@fontsource\lora'))) { Write-Host 'Installing components (1-2 minutes)...'; Push-Location $root; & npm.cmd install; Pop-Location }
Stop-Background; Start-Sleep -Milliseconds 500
$busy = Test-Site
$run = '--headless "' + $node + '" "' + (Join-Path $root 'scripts\background.js') + '"'
try {
  $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument $run -WorkingDirectory $root
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $me
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $set -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) -Description 'Runs the ALAQSYBA learning site on this computer.' -Force | Out-Null
  Start-ScheduledTask -TaskName $TaskName
  Write-Host 'OK  ALAQSYBA will start by itself when you sign in to Windows.'
} catch {
  # Some computers do not allow scheduled tasks without administrator rights. The Startup folder does the same.
  New-Link $startup $run 7; Start-Process $startup
  Write-Host 'OK  ALAQSYBA will start by itself when you sign in to Windows (Startup folder).'
}
New-Link $icon ('--headless "' + $node + '" "' + (Join-Path $root 'scripts\open.js') + '"') 1
Remove-OldName
Write-Host 'OK  The ALAQSYBA icon is on your desktop.'
if ($busy) { Write-Host 'NOTE  ALAQSYBA is still running from a terminal window. Close that window: the background copy takes over within 30 seconds.' }
for ($i = 0; $i -lt 30 -and -not (Test-Site); $i++) { Start-Sleep -Milliseconds 500 }
if (Test-Site) { Write-Host "OK  ALAQSYBA answers at http://127.0.0.1:$Port"; if (-not $NoOpen) { Start-Process $icon } }
else { Write-Host ('PROBLEM  ALAQSYBA did not start. Details are in ' + (Join-Path $root 'data\lumen.log')) }
