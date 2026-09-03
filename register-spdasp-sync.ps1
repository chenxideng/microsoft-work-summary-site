$ErrorActionPreference = "Stop"

$TaskName = "GCPS-Partner-SPDASP-Weekly-Sync"
$ScriptPath = Join-Path $PSScriptRoot "sync-spdasp-reports.ps1"
if (-not (Test-Path -LiteralPath $ScriptPath -PathType Leaf)) {
  throw "Sync script not found: $ScriptPath"
}

$action = New-ScheduledTaskAction `
  -Execute "powershell.exe" `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$ScriptPath`"" `
  -WorkingDirectory $PSScriptRoot

$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At "10:30 AM"
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Principal $principal `
  -Description "Read the ten local Partner SPD/ASP reports every Monday at 10:30 and atomically update the tenant-isolated portal reports." | Out-Null

$task = Get-ScheduledTask -TaskName $TaskName
$taskInfo = Get-ScheduledTaskInfo -TaskName $TaskName
Write-Host "Scheduled task '$TaskName' registered." -ForegroundColor Green
Write-Host "State: $($task.State)" -ForegroundColor Cyan
Write-Host "Next run: $($taskInfo.NextRunTime)" -ForegroundColor Cyan
Write-Host "Log: $(Join-Path $PSScriptRoot 'spdasp-sync.log')" -ForegroundColor Cyan
