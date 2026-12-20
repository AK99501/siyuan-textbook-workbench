$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

$env:PIP_CACHE_DIR = Join-Path $ProjectRoot ".cache\pip"
$env:npm_config_cache = Join-Path $ProjectRoot ".cache\npm"
$env:PYTHONPYCACHEPREFIX = Join-Path $ProjectRoot ".cache\pycache"
$env:TEMP = Join-Path $ProjectRoot ".cache\tmp"
$env:TMP = Join-Path $ProjectRoot ".cache\tmp"

$DistIndex = Join-Path $ProjectRoot "frontend\dist\index.html"
if (-not (Test-Path $DistIndex)) {
    Write-Host "Building frontend production bundle..." -ForegroundColor Cyan
    Push-Location (Join-Path $ProjectRoot "frontend")
    try {
        npm run build
    } finally {
        Pop-Location
    }
}

$VenvPy = Join-Path $ProjectRoot "backend\.venv\Scripts\python.exe"
Write-Host "Starting single-process Workbench (API + Web UI) on http://127.0.0.1:8765 ..." -ForegroundColor Green
Set-Location (Join-Path $ProjectRoot "backend")
& $VenvPy -m uvicorn app.main:app --host 127.0.0.1 --port 8765
