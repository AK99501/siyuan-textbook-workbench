$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

$env:PIP_CACHE_DIR = Join-Path $ProjectRoot ".cache\pip"
$env:npm_config_cache = Join-Path $ProjectRoot ".cache\npm"
$env:PYTHONPYCACHEPREFIX = Join-Path $ProjectRoot ".cache\pycache"
$env:TEMP = Join-Path $ProjectRoot ".cache\tmp"
$env:TMP = Join-Path $ProjectRoot ".cache\tmp"

$VenvPy = Join-Path $ProjectRoot "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $VenvPy)) {
    throw "未找到虚拟环境 $VenvPy，请先运行 .\scripts\setup.ps1"
}

Write-Host "Starting Backend (FastAPI + PyMuPDF) on http://127.0.0.1:8765 ..." -ForegroundColor Cyan
$BackendProc = Start-Process -FilePath $VenvPy `
    -ArgumentList @("-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8765", "--reload") `
    -WorkingDirectory (Join-Path $ProjectRoot "backend") `
    -PassThru

try {
    Write-Host "Starting Frontend (React + Vite + PDF.js) on http://127.0.0.1:5173 ..." -ForegroundColor Cyan
    Push-Location (Join-Path $ProjectRoot "frontend")
    npm run dev -- --host 127.0.0.1 --port 5173
} finally {
    Pop-Location
    if ($BackendProc -and -not $BackendProc.HasExited) {
        Write-Host "Stopping Backend process ($($BackendProc.Id))..." -ForegroundColor Yellow
        Stop-Process -Id $BackendProc.Id -Force -ErrorAction SilentlyContinue
    }
}
