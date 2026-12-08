# Stops the Compose stack (Docker or Podman) and removes its containers and network.
$ErrorActionPreference = 'Stop'

# Use Docker if it is installed, otherwise Podman.
$engine = Get-Command docker, podman -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $engine) {
    Write-Host 'Neither Docker nor Podman was found on the PATH.' -ForegroundColor Red
    exit 1
}
Write-Host "Using $($engine.Source)"

& $engine.Source compose -f "$PSScriptRoot/docker-compose.yml" down
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Failed to stop the stack. Is Docker Desktop (or the Podman machine) running?' -ForegroundColor Red
    exit $LASTEXITCODE
}

Write-Host 'Stack stopped.' -ForegroundColor Green
