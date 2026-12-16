# Sends the daily fee report to Slack at 08:00 from this PC: starts the fee
# auditor if it isn't running, then asks for today's report. If the PC is off
# or asleep at 08:00, Windows runs it as soon as you are signed in.
#
#   Install (once):  powershell -ExecutionPolicy Bypass -File daily-slack-report.ps1 -Install
#   Remove:          powershell -ExecutionPolicy Bypass -File daily-slack-report.ps1 -Remove
param([switch]$Install, [switch]$Remove)

$taskName = "FBA Fee Auditor - daily Slack report"
$app = Split-Path -Parent $PSScriptRoot
$log = Join-Path $app ".data\daily-report.log"

if ($Remove) { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false; return }
if ($Install) {
    # conhost --headless: no window flashes up at 08:00.
    $action = New-ScheduledTaskAction -Execute "conhost.exe" `
        -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::FromMinutes(45))
    Register-ScheduledTask -TaskName $taskName -Force -Action $action -Settings $settings `
        -Trigger (New-ScheduledTaskTrigger -Daily -At "08:00") `
        -Description "Starts the FBA fee auditor if needed and posts the daily fee report to Slack." | Out-Null
    Get-ScheduledTaskInfo -TaskName $taskName | Select-Object TaskName, NextRunTime
    return
}

function Write-Log($text) { Add-Content -Path $log -Encoding utf8 -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $text) }
function Test-Port($port) { [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) }

# Just after sign-in the network and the gateway may need a few minutes.
for ($try = 1; $try -le 6; $try++) {
    try {
        if (-not (Test-Port 3002)) {
            Write-Log "Starting the fee auditor"
            Start-Process cmd -WorkingDirectory $app -WindowStyle Hidden -ArgumentList '/c pnpm dev > .data\dev.log 2>&1'
            for ($i = 0; $i -lt 60 -and -not (Test-Port 3002); $i++) { Start-Sleep 2 }
        }
        for ($i = 0; $i -lt 60 -and -not (Test-Port 5001); $i++) { Start-Sleep 2 }
        if (-not (Test-Port 5001)) { throw "The Amazon gateway isn't running" }
        $r = Invoke-RestMethod -Method Post -Uri "http://localhost:3002/api/measurement-alerts/check?auto=1" -TimeoutSec 400
        Write-Log "$($r.outcome): $($r.message) sent=$($r.emailed) $($r.emailError)"
        if ($r.emailed -or $r.outcome -eq "disabled") { exit 0 }
    } catch { Write-Log "Try $try failed: $($_.Exception.Message)" }
    Start-Sleep 300
}
Write-Log "Gave up for today"
exit 1
