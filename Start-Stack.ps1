# Builds (if needed) and starts the Compose stack (Docker or Podman) in the background.
param(
    [switch]$AzureCli,
    [switch]$AzureLogin
)

$ErrorActionPreference = 'Stop'

# Check .env before building anything.
$envFile = Join-Path $PSScriptRoot '.env'
if (-not (Test-Path $envFile)) {
    Copy-Item (Join-Path $PSScriptRoot '.env.example') $envFile
    Write-Host 'There was no .env file, so one was created from .env.example.' -ForegroundColor Yellow
}

$config = @{}
foreach ($line in Get-Content $envFile) {
    if ($line -match '^\s*([A-Za-z_]\w*)\s*=\s*(.*)$') {
        $name, $value = $Matches[1], $Matches[2]
        # Like Compose: drop surrounding quotes, or a trailing " # comment" if unquoted.
        $config[$name] = if ($value -match '^(["''])(.*?)\1') { $Matches[2] } else { ($value -replace '(^|\s+)#.*$').Trim() }
    }
}

$problems = @()
$guid = '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
if ($config.ENTRA_TENANT_ID -notmatch $guid -and $config.ENTRA_TENANT_ID -notmatch '^[\w-]+(\.[\w-]+)+$') {
    $problems += 'ENTRA_TENANT_ID: enter the Directory (tenant) ID from the Entra app registration.'
}
if ($config.ENTRA_CLIENT_ID -notmatch $guid) {
    $problems += 'ENTRA_CLIENT_ID: enter the Application (client) ID from the Entra app registration.'
}
# A setting that is left out uses the backend's default; one that is present but blank does not.
foreach ($name in 'LLM_BASE_URL', 'FABRIC_MCP_URL') {
    if ($config.ContainsKey($name) -and $config[$name] -notmatch '^https?://[^\s<>]+$') {
        $problems += "${name}: enter a full URL starting with http:// or https://."
    }
}
if ($config.LLM_BASE_URL -match '^https?://(localhost|127\.0\.0\.1)([:/]|$)') {
    $problems += 'LLM_BASE_URL: use host.docker.internal instead of localhost, which is the container itself.'
}
if ($config.LLM_API_KEY -match '^\s*<') {
    $problems += 'LLM_API_KEY: enter a key, or leave it empty for Azure Entra authentication.'
}
if ($config.ContainsKey('LLM_MODEL') -and $config.LLM_MODEL -notmatch '^[^<]') {
    $problems += 'LLM_MODEL: enter the model or deployment name.'
}
# The backend crashes at startup if either of these is malformed.
if ($config.LLM_TEMPERATURE -and $config.LLM_TEMPERATURE -notmatch '^\d*\.?\d+$') {
    $problems += 'LLM_TEMPERATURE: enter a number such as 0 or 0.7, or leave it empty.'
}
$date = [datetime]::MinValue
if ($config.DEMO_DATE -and -not [datetime]::TryParseExact($config.DEMO_DATE, 'yyyy-MM-dd', [cultureinfo]::InvariantCulture, 'None', [ref]$date)) {
    $problems += 'DEMO_DATE: enter a date as YYYY-MM-DD, or leave it empty.'
}

if ($problems) {
    Write-Host "The stack was not started. Fix these settings in ${envFile}:" -ForegroundColor Red
    $problems | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
    Write-Host "To edit it, run: notepad `"$envFile`""
    Write-Host 'Then run Start-Stack.ps1 again. The README explains the Entra app registration.'
    exit 1
}

# Use Docker if it is installed, otherwise Podman.
$engine = Get-Command docker, podman -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $engine) {
    Write-Host 'Neither Docker nor Podman was found on the PATH.' -ForegroundColor Red
    exit 1
}
Write-Host "Using $($engine.Source)"

$composeFiles = @('-f', "$PSScriptRoot/docker-compose.yml")
if ($AzureCli -or $AzureLogin) {
    $composeFiles += @('-f', "$PSScriptRoot/docker-compose.azure-cli.yml")
}
if ($AzureLogin) {
    & $engine.Source compose @composeFiles build backend
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Failed to build the Azure CLI backend image.' -ForegroundColor Red
        exit $LASTEXITCODE
    }
    & $engine.Source compose @composeFiles run --rm --no-deps backend az login --use-device-code --allow-no-subscriptions --tenant $config.ENTRA_TENANT_ID --output none
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Azure sign-in failed. The stack was not started.' -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

& $engine.Source compose @composeFiles up --build --detach
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Failed to start the stack. Is Docker Desktop (or the Podman machine) running?' -ForegroundColor Red
    exit $LASTEXITCODE
}

Write-Host 'Frontend: http://localhost:3000' -ForegroundColor Green
Write-Host 'Backend:  http://localhost:8000' -ForegroundColor Green
