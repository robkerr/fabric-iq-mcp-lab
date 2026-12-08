# Stops the Docker Compose stack and removes its containers and network.
$ErrorActionPreference = 'Stop'

docker compose --project-directory $PSScriptRoot down
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Failed to stop the stack. Is Docker Desktop running?' -ForegroundColor Red
    exit $LASTEXITCODE
}

Write-Host 'Stack stopped.' -ForegroundColor Green
