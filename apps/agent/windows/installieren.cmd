@echo off
rem Startet die Installation ohne Aenderung der PowerShell-Richtlinie des Systems
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
pause
