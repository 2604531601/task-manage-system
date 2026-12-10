param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Start', 'Stop', 'Status', 'Install', 'Uninstall')]
    [string]$Action
)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$python = Join-Path $projectRoot '.venv\Scripts\python.exe'
$pythonw = Join-Path $projectRoot '.venv\Scripts\pythonw.exe'
$runner = Join-Path $PSScriptRoot 'background_service.py'
$runtime = Join-Path $projectRoot 'data\runtime'
$pidFile = Join-Path $runtime 'service.json'
$hash = [Security.Cryptography.SHA256]::Create()
try { $suffix = ([BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($projectRoot.ToLowerInvariant())))).Replace('-', '').Substring(0, 12) }
finally { $hash.Dispose() }
$taskName = "DailyTaskManager-$suffix"
$runnerArguments = '"' + $runner + '"'

function Test-PythonExecutable($path) {
    if ($path -ieq $pythonw) { return $true }
    # Windows venv launchers may delegate to the base Python interpreter.
    $venvConfig = Join-Path $projectRoot '.venv\pyvenv.cfg'
    if (Test-Path -LiteralPath $venvConfig) {
        $config = Get-Content -LiteralPath $venvConfig -Raw
        if ($config -match '(?m)^home\s*=\s*(.+)$') {
            return $path -ieq (Join-Path $Matches[1].Trim() 'pythonw.exe')
        }
    }
    return $false
}

function Initialize-Environment {
    if (-not (Test-Path -LiteralPath $python)) {
        if (Get-Command py -ErrorAction SilentlyContinue) { & py -3 -m venv (Join-Path $projectRoot '.venv') }
        else { & python -m venv (Join-Path $projectRoot '.venv') }
        if ($LASTEXITCODE -ne 0) { throw 'Cannot create virtual environment. Install Python 3.10+.' }
    }
    & $python -c "import importlib.util, sys; sys.exit(0 if all(importlib.util.find_spec(m) for m in ['flask', 'openpyxl']) else 1)"
    if ($LASTEXITCODE -ne 0) {
        & $python -m pip install -r (Join-Path $projectRoot 'requirements.txt')
        if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
    }
    if (-not (Test-Path -LiteralPath $pythonw)) { throw 'pythonw.exe not found; reinstall Python with Windows support.' }
}

function Get-ServiceProcess {
    if (-not (Test-Path -LiteralPath $pidFile)) { return $null }
    try {
        $record = Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
        $servicePid = [int]$record.pid
        if ($servicePid -le 0) { return $null }
        $process = Get-CimInstance Win32_Process -Filter "ProcessId = $servicePid"
        # Never stop an unrelated process if a stale PID has been reused.
        if ($process -and (Test-PythonExecutable $process.ExecutablePath) -and $process.CommandLine.Contains($runnerArguments)) { return $process }
    } catch { return $null }
    return $null
}

function Get-OwnedTask {
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($task) {
        if ($task.Actions.Count -ne 1 -or $task.Actions[0].Execute -ine $pythonw -or $task.Actions[0].Arguments -cne $runnerArguments) {
            throw "Task name collision: $taskName. Existing task is not owned by this checkout."
        }
    }
    return $task
}

try {
    switch ($Action) {
        'Start' {
            if (Get-ServiceProcess) { Write-Host 'Already running: http://127.0.0.1:5000'; break }
            Initialize-Environment
            & $python -c "import socket, sys; s=socket.socket(); sys.exit(1 if s.connect_ex(('127.0.0.1',5000)) == 0 else 0)"
            if ($LASTEXITCODE -ne 0) { throw 'Port 5000 is already occupied. Stop the foreground app or other service first.' }
            New-Item -ItemType Directory -Path $runtime -Force | Out-Null
            $process = Start-Process -FilePath $pythonw -ArgumentList $runnerArguments -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru
            $ready = $false
            for ($attempt = 0; $attempt -lt 30; $attempt++) {
                Start-Sleep -Milliseconds 300
                $process.Refresh()
                if ($process.HasExited) { break }
                if (Get-ServiceProcess) {
                    try {
                        $response = Invoke-WebRequest -Uri 'http://127.0.0.1:5000/api/tasks' -UseBasicParsing -TimeoutSec 1
                        if ($response.StatusCode -eq 200) { $ready = $true; break }
                    } catch { }
                }
            }
            $process.Refresh()
            if (-not $ready -or $process.HasExited) { throw "Startup failed or timed out. Inspect $runtime\service.log. Check whether port 5000 is occupied." }
            Write-Host 'Running in background: http://127.0.0.1:5000'
            Write-Host "Logs: $runtime\service.log"
        }
        'Stop' {
            $task = Get-OwnedTask
            # Cancel scheduler restarts before stopping a scheduled instance.
            if ($task -and $task.State -eq 'Running') { Stop-ScheduledTask -TaskName $taskName }
            $process = Get-ServiceProcess
            if ($process) { Stop-Process -Id $process.ProcessId -ErrorAction Stop; Write-Host 'Background service stopped.' }
            else { Write-Host 'No background service is running (or the scheduled instance was stopped).' }
        }
        'Status' {
            $process = Get-ServiceProcess
            if ($process) { Write-Host "Running (PID $($process.ProcessId)): http://127.0.0.1:5000" }
            else { Write-Host 'Background service is not running.' }
            $task = Get-OwnedTask
            if ($task) { Write-Host "Auto-start task: $taskName [$($task.State)]" }
            else { Write-Host 'Auto-start is not installed for this checkout.' }
            Write-Host "Logs: $runtime\service.log"
        }
        'Install' {
            Initialize-Environment
            $existing = Get-OwnedTask
            $identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
            $taskAction = New-ScheduledTaskAction -Execute $pythonw -Argument $runnerArguments -WorkingDirectory $projectRoot
            $trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity
            $principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
            $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
            Register-ScheduledTask -TaskName $taskName -Action $taskAction -Trigger $trigger -Principal $principal -Settings $settings -Description "Local task manager: $projectRoot" -Force | Out-Null
            Write-Host "Auto-start installed: $taskName"
            Write-Host 'Starts at your next Windows login. It has NOT been started now.'
        }
        'Uninstall' {
            $task = Get-OwnedTask
            if ($task) {
                # Remove registration only; use Stop separately to stop a running service.
                Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
                Write-Host "Auto-start removed: $taskName"
            } else { Write-Host 'Auto-start is not installed for this checkout.' }
            Write-Host 'To stop an existing process, run stop-background.bat.'
        }
    }
} catch {
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
