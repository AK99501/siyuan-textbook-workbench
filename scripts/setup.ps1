$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

# 强制将所有缓存与临时目录隔离在 D 盘项目内部，严禁写入 C 盘默认缓存
$env:PIP_CACHE_DIR = Join-Path $ProjectRoot ".cache\pip"
$env:npm_config_cache = Join-Path $ProjectRoot ".cache\npm"
$env:PYTHONPYCACHEPREFIX = Join-Path $ProjectRoot ".cache\pycache"
$env:TEMP = Join-Path $ProjectRoot ".cache\tmp"
$env:TMP = Join-Path $ProjectRoot ".cache\tmp"

foreach ($dir in @($env:PIP_CACHE_DIR, $env:npm_config_cache, $env:PYTHONPYCACHEPREFIX, $env:TEMP, "$ProjectRoot\data\cache", "$ProjectRoot\data\samples")) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

Write-Host "[1/3] Checking Python virtual environment..." -ForegroundColor Cyan
$VenvPy = Join-Path $ProjectRoot "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $VenvPy)) {
    $Candidates = @(
        "python",
        "C:\Users\99501\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
    )
    $FoundPy = $null
    foreach ($c in $Candidates) {
        $cmd = Get-Command $c -ErrorAction SilentlyContinue
        if ($cmd -and ($cmd.Source -notmatch "WindowsApps")) {
            $FoundPy = $cmd.Source
            break
        }
        if (Test-Path $c) {
            $FoundPy = $c
            break
        }
    }
    if (-not $FoundPy) {
        throw "未找到可用的 Python 3.10+ 解释器，请检查系统 Python 安装路径。"
    }
    & $FoundPy -m venv (Join-Path $ProjectRoot "backend\.venv")
}

Write-Host "[2/3] Installing backend Python dependencies..." -ForegroundColor Cyan
& $VenvPy -m pip install --upgrade pip
& $VenvPy -m pip install -r (Join-Path $ProjectRoot "backend\requirements.txt")

Write-Host "[3/3] Installing frontend npm dependencies..." -ForegroundColor Cyan
Push-Location (Join-Path $ProjectRoot "frontend")
try {
    npm install --cache $env:npm_config_cache --registry=https://registry.npmmirror.com --no-audit --no-fund
} finally {
    Pop-Location
}

Write-Host "Setup completed! Run .\scripts\dev.ps1 to start the workbench." -ForegroundColor Green
