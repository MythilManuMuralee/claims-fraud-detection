<#
.SYNOPSIS
  Stops what start-demo.ps1 started: the two Dapr apps, the Vite dev server, Mailpit and the optional SQL Server container.
  The Dapr containers (dapr_redis, dapr_placement, dapr_zipkin) are left running.
#>
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$dapr = (Get-Command dapr -ErrorAction SilentlyContinue).Source
if (-not $dapr) { $dapr = @('C:\dapr\dapr.exe', (Join-Path $HOME '.dapr\bin\dapr.exe')) | Where-Object { Test-Path $_ } | Select-Object -First 1 }
$docker = (Get-Command docker -ErrorAction SilentlyContinue).Source
if (-not $docker) { $docker = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe' }

function Stop-PortOwner([int]$Port) {
    $owners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($id in $owners) {
        if ($id -gt 4) { & taskkill.exe /PID $id /T /F *> $null }
    }
}

if ($dapr) {
    foreach ($appId in 'claims-api', 'claims-notification-worker') {
        Write-Host "Stopping Dapr app $appId..."
        & $dapr stop --app-id $appId *> $null
    }
} else {
    Write-Host 'Dapr CLI not found; stopping the processes by port instead.' -ForegroundColor Yellow
}

# Cleanup: anything still listening on the demo ports, including the Vite node process.
foreach ($port in 5071, 5072, 5173) { Stop-PortOwner $port }

if (Test-Path $docker) {
    Write-Host 'Stopping Mailpit and the optional SQL Server container...'
    & $docker compose --profile sql down *> $null
}

Start-Sleep -Seconds 2
foreach ($port in 5071, 5072, 5173) {
    $state = if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { 'STILL IN USE' } else { 'free' }
    Write-Host "Port ${port}: $state"
}
Write-Host 'Done. The Dapr containers were not touched.'
