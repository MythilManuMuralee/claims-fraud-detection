<#
.SYNOPSIS
  Starts the whole ClaimAssist demo: Mailpit, optional SQL Server container, API, notification worker and the React client.

.PARAMETER SqlMode
  Express: use the default connection string (localhost\SQLEXPRESS, Windows authentication).
  Docker : start the SQL Server 2022 container from docker-compose.yml (profile "sql") and point the API at it.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -SqlMode Docker

.NOTES
  The SA password used in Docker mode is a public, demo-only value (also stored in docker-compose.yml).
  Never reuse it anywhere else. Logs are written to the logs folder in the repository root.
#>
[CmdletBinding()]
param(
    [ValidateSet('Express', 'Docker')]
    [string]$SqlMode = 'Express',
    [int]$HealthTimeoutSeconds = 180
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$logs = Join-Path $root 'logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null

# Demo-only credential, identical to docker-compose.yml. Not a real secret.
$demoSaPassword = 'Claims_Demo_Passw0rd!'
$dockerConnection = "Server=localhost,1433;Database=ClaimsFraudDemo;User Id=sa;Password=$demoSaPassword;TrustServerCertificate=True;MultipleActiveResultSets=true"

function Stop-WithMessage([string]$Message) {
    Write-Host ''
    Write-Host "ERROR: $Message" -ForegroundColor Red
    exit 1
}

function Find-Tool([string]$Name, [string[]]$Candidates, [string]$Hint) {
    $command = Get-Command $Name -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    foreach ($candidate in $Candidates) {
        if ($candidate -and (Test-Path $candidate)) { return $candidate }
    }
    Stop-WithMessage "$Name was not found on PATH or in the usual install folders. $Hint"
}

function Test-PortFree([int]$Port) {
    return -not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

function Wait-Until([scriptblock]$Condition, [int]$TimeoutSeconds, [string]$What) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (& $Condition) { return $true }
        Start-Sleep -Seconds 2
    }
    Write-Host "Timed out waiting for $What." -ForegroundColor Yellow
    return $false
}

# 1. Tools ------------------------------------------------------------------------------------
$dotnet = Find-Tool 'dotnet' @(
    (Join-Path $HOME '.dotnet\dotnet.exe'),
    (Join-Path $env:ProgramFiles 'dotnet\dotnet.exe')
) 'Install the .NET 10 SDK: winget install --id Microsoft.DotNet.SDK.10'
$dapr = Find-Tool 'dapr' @(
    'C:\dapr\dapr.exe',
    (Join-Path $HOME '.dapr\bin\dapr.exe')
) 'Install the Dapr CLI: winget install --id Dapr.CLI'
$npm = Find-Tool 'npm' @((Join-Path $env:ProgramFiles 'nodejs\npm.cmd')) 'Install Node.js LTS: winget install --id OpenJS.NodeJS.LTS'
$docker = Find-Tool 'docker' @((Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe')) 'Install Docker Desktop: winget install --id Docker.DockerDesktop'
Write-Host "dotnet: $dotnet"
Write-Host "dapr  : $dapr"

# 2. Docker and Dapr --------------------------------------------------------------------------
& $docker info *> $null
if ($LASTEXITCODE -ne 0) {
    Stop-WithMessage 'Docker is not running. Start Docker Desktop, wait until it reports "Engine running", then run this script again.'
}
$daprRedis = & $docker ps --filter 'name=dapr_redis' --filter 'status=running' --format '{{.Names}}'
if (-not $daprRedis) {
    Stop-WithMessage "Dapr is not initialised (no running dapr_redis container). Run: `"$dapr`" init"
}

foreach ($port in 5071, 5072, 5173) {
    if (-not (Test-PortFree $port)) {
        Stop-WithMessage "Port $port is already in use. Run scripts\stop-demo.ps1 or close the program using it."
    }
}

# 3. Containers -------------------------------------------------------------------------------
Write-Host 'Starting Mailpit...'
& $docker compose up -d mailpit
if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'Could not start Mailpit (docker compose up -d mailpit failed). Is port 1025 or 8025 in use?' }

if ($SqlMode -eq 'Docker') {
    Write-Host 'Starting SQL Server 2022 container (first start downloads the image and can take a few minutes)...'
    & $docker compose --profile sql up -d sqlserver
    if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'Could not start the sqlserver container. Is port 1433 in use (for example by a local SQL Server)?' }
    $containerId = (& $docker compose ps -q sqlserver | Select-Object -First 1)
    $ready = Wait-Until {
        & $docker exec $containerId /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P $demoSaPassword -Q 'SELECT 1' -b *> $null
        return ($LASTEXITCODE -eq 0)
    } 240 'SQL Server to accept connections'
    if (-not $ready) { Stop-WithMessage 'SQL Server did not become ready. Check: docker compose --profile sql logs sqlserver' }
    $env:ConnectionStrings__Claims = $dockerConnection
    Write-Host 'SQL Server is ready on localhost,1433 (user sa, demo-only password from docker-compose.yml).'
} else {
    Write-Host 'Using the default connection string (localhost\SQLEXPRESS, Windows authentication).'
    Remove-Item Env:\ConnectionStrings__Claims -ErrorAction SilentlyContinue
}

# 4. Build once -------------------------------------------------------------------------------
Write-Host 'Restoring tools and building the solution once...'
Push-Location (Join-Path $root 'backend')
& $dotnet tool restore
$toolExit = $LASTEXITCODE
Pop-Location
if ($toolExit -ne 0) { Stop-WithMessage 'dotnet tool restore failed.' }
& $dotnet build (Join-Path $root 'ClaimsFraud.sln') --nologo -v quiet
if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'dotnet build failed. Fix the build errors above and run the script again.' }

# 5. API and worker under Dapr ----------------------------------------------------------------
$env:ASPNETCORE_ENVIRONMENT = 'Development'
$components = Join-Path $root 'dapr\components'

function Start-DaprApp([string]$AppId, [int]$Port, [string]$Project, [string]$LogName) {
    $projectPath = Join-Path $root $Project
    $arguments = "run --app-id $AppId --app-port $Port --resources-path `"$components`" -- `"$dotnet`" run --no-build --project `"$projectPath`" --urls http://localhost:$Port"
    Start-Process -FilePath $dapr -ArgumentList $arguments -WorkingDirectory $root -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logs "$LogName.log") -RedirectStandardError (Join-Path $logs "$LogName.err.log") | Out-Null
}

Write-Host 'Starting the API (5071) and the notification worker (5072) under Dapr...'
Start-DaprApp 'claims-api' 5071 'backend\ClaimsFraud.Api' 'api'
Start-DaprApp 'claims-notification-worker' 5072 'backend\ClaimsFraud.NotificationWorker' 'worker'

# 6. Frontend ---------------------------------------------------------------------------------
$frontend = Join-Path $root 'frontend'
if (-not (Test-Path (Join-Path $frontend 'node_modules'))) {
    Write-Host 'Installing frontend packages (npm install)...'
    Push-Location $frontend
    & $npm install --no-audit --no-fund
    $installExit = $LASTEXITCODE
    Pop-Location
    if ($installExit -ne 0) { Stop-WithMessage 'npm install failed.' }
}
Write-Host 'Starting the React client (5173)...'
Start-Process -FilePath 'cmd.exe' -ArgumentList '/c npm run dev -- --host localhost --port 5173 --strictPort' -WorkingDirectory $frontend -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs 'frontend.log') -RedirectStandardError (Join-Path $logs 'frontend.err.log') | Out-Null

# 7. Wait for health --------------------------------------------------------------------------
function Test-Url([string]$Url) {
    try { return ((Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) } catch { return $false }
}
Write-Host 'Waiting for http://localhost:5071/api/health (the API applies migrations and seeds data on first start)...'
if (-not (Wait-Until { Test-Url 'http://localhost:5071/api/health' } $HealthTimeoutSeconds 'the API health endpoint')) {
    Stop-WithMessage 'The API did not become healthy. See logs\api.log and logs\api.err.log (SQL Server reachable? connection string correct?).'
}
Wait-Until { Test-Url 'http://localhost:5072/health' } 60 'the worker health endpoint' | Out-Null
Wait-Until { Test-Url 'http://localhost:5173' } 60 'the React client' | Out-Null

Write-Host ''
Write-Host 'ClaimAssist is running.' -ForegroundColor Green
Write-Host '  App (claimant form + investigator queue): http://localhost:5173'
Write-Host '  API health                              : http://localhost:5071/api/health'
Write-Host '  Mailpit (OTP and alert emails)          : http://localhost:8025'
Write-Host "  Logs                                    : $logs"
Write-Host 'Stop everything with: powershell -ExecutionPolicy Bypass -File scripts\stop-demo.ps1'
