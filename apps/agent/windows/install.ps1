# Poker-Tracker Windows-Import-Agent – Installation für den angemeldeten Benutzer (keine Administratorrechte nötig)
# Start: Doppelklick auf "installieren.cmd" (ruft dieses Skript auf).
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$source = Join-Path $here 'poker-agent.exe'
$target = Join-Path $env:LOCALAPPDATA 'Programs\PokerTracker-Agent'
$exe = Join-Path $target 'poker-agent.exe'
$taskName = 'PokerTracker-Agent'

Write-Host 'Poker-Tracker – Windows-Import-Agent wird installiert' -ForegroundColor Cyan
if (-not (Test-Path $source)) { throw "poker-agent.exe nicht gefunden neben $($MyInvocation.MyCommand.Path)" }

# Laufenden Agenten anhalten (Update)
Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Get-Process poker-agent -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

New-Item -ItemType Directory -Force -Path $target | Out-Null
Copy-Item $source $exe -Force
Copy-Item (Join-Path $here 'deinstallieren.cmd') $target -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $here 'uninstall.ps1') $target -Force -ErrorAction SilentlyContinue

# Einrichtung (Server-Adresse, Gerätezugang, Ordner, OneDrive-Backup-Ordner)
& $exe setup
if ($LASTEXITCODE -ne 0) { throw 'Einrichtung abgebrochen.' }

# Start bei jeder Anmeldung, ohne sichtbares Fenster (conhost --headless)
$action = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\conhost.exe" -Argument "--headless `"$exe`" run" -WorkingDirectory $target
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Poker-Tracker: lädt Dateien aus den eingerichteten Ordnern hoch und kopiert Backups nach OneDrive.' -Force | Out-Null
Start-ScheduledTask -TaskName $taskName

Write-Host ''
Write-Host 'Fertig. Der Agent läuft jetzt im Hintergrund und startet bei jeder Anmeldung.' -ForegroundColor Green
Write-Host 'Status: http://127.0.0.1:47823/'
Write-Host "Einstellungen ändern: `"$exe`" setup  (danach Agent neu starten oder neu anmelden)"
Start-Sleep -Seconds 3
Start-Process 'http://127.0.0.1:47823/'
