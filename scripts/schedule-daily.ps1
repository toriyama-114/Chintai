# Registers a Windows scheduled task that refreshes the listing data every morning at 07:00.
# If "publish": true is set in fetch.config.json, the encrypted upload runs after the fetch as well.
#
#   Register:    powershell -ExecutionPolicy Bypass -File scripts\schedule-daily.ps1
#   Unregister:  Unregister-ScheduledTask -TaskName 'Futaribeya-Fetch' -Confirm:$false
#
# - Runs only while you are signed in. If the PC was asleep or off at 07:00, it runs when the PC is next available.
# - The output of each run is written to fetch.log in the repository root (overwritten every time).
# - This file is kept ASCII-only on purpose: Windows PowerShell 5.1 misreads UTF-8 files without a BOM.

$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$npm = (Get-Command npm.cmd).Source
# Use the SID rather than the account name: name lookup fails on some machines (e.g. Microsoft accounts).
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value

$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c ""{0}" run fetch > fetch.log 2>&1"' -f $npm) -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Daily -At '07:00'
# A full fetch of every page can take around an hour, so allow up to three.
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 3)
$principal = New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName 'Futaribeya-Fetch' -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Daily refresh of rental listing data (private use)' -Force | Out-Null

Write-Host 'Registered: the listing data will be refreshed every day at 07:00.'
