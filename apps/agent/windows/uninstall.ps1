# Poker-Tracker Windows-Import-Agent entfernen. Mit -Alles werden auch Einstellungen und Gerätezugang gelöscht.
param([switch]$Alles)
$ErrorActionPreference = 'Continue'
$taskName = 'PokerTracker-Agent'
Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
Get-Process poker-agent -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1
$target = Join-Path $env:LOCALAPPDATA 'Programs\PokerTracker-Agent'
Remove-Item (Join-Path $target 'poker-agent.exe') -Force -ErrorAction SilentlyContinue
if ($Alles) {
  Remove-Item (Join-Path $env:APPDATA 'PokerTracker-Agent') -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'Einstellungen und Gerätezugang gelöscht. Den Gerätezugang in der App bitte zusätzlich widerrufen.'
}
Write-Host 'Agent entfernt. Kopierte Backups im OneDrive-Ordner bleiben erhalten.' -ForegroundColor Green
