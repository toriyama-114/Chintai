# 物件データを毎朝 7:00 に取得し直すタスクを、Windows のタスク スケジューラに登録する。
#   登録:  powershell -ExecutionPolicy Bypass -File scripts\schedule-daily.ps1
#   解除:  Unregister-ScheduledTask -TaskName 'Futaribeya-Fetch' -Confirm:$false
# PC がスリープ中だった場合は、次に起動したときに実行される。

$repo = Split-Path -Parent $PSScriptRoot
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source

$action = New-ScheduledTaskAction -Execute $npm -Argument 'run fetch' -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Daily -At '07:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)

Register-ScheduledTask -TaskName 'Futaribeya-Fetch' -Action $action -Trigger $trigger -Settings $settings `
  -Description '賃貸物件データの毎日更新（自分たち専用）' -Force | Out-Null

Write-Host '毎朝 7:00 に物件データを更新するタスクを登録しました。'
