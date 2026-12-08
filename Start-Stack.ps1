# Builds (if needed) and starts the Docker Compose stack in the background.
$ErrorActionPreference = 'Stop'

docker compose --project-directory $PSScriptRoot up --build --detach
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Failed to start the stack. Is Docker Desktop running?' -ForegroundColor Red
    exit $LASTEXITCODE
}

Write-Host 'Frontend: http://localhost:3000' -ForegroundColor Green
Write-Host 'Backend:  http://localhost:8000' -ForegroundColor Green
