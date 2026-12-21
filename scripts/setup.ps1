param(
    [switch]$ForceFrontend,
    [string]$NpmRegistry = ""
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

# 将所有包管理与运行期缓存隔离在项目 .cache 目录内
$env:PIP_CACHE_DIR = Join-Path $ProjectRoot ".cache\pip"
$env:npm_config_cache = Join-Path $ProjectRoot ".cache\npm"
$env:PYTHONPYCACHEPREFIX = Join-Path $ProjectRoot ".cache\pycache"
$env:TEMP = Join-Path $ProjectRoot ".cache\tmp"
$env:TMP = Join-Path $ProjectRoot ".cache\tmp"

foreach ($dir in @($env:PIP_CACHE_DIR, $env:npm_config_cache, $env:PYTHONPYCACHEPREFIX, $env:TEMP, "$ProjectRoot\data\cache", "$ProjectRoot\data\samples", "$ProjectRoot\data\sessions")) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

# 0. 若尚未创建 .env，自动初始化并预填本机默认思源 data 路径
$EnvFile = Join-Path $ProjectRoot ".env"
$EnvExample = Join-Path $ProjectRoot ".env.example"
if (-not (Test-Path $EnvFile) -and (Test-Path $EnvExample)) {
    $DefaultSyData = Join-Path $env:USERPROFILE "SiYuan\data"
    $Content = (Get-Content $EnvExample -Raw) -replace 'C:\\Users\\<your-name>\\SiYuan\\data', $DefaultSyData
    Set-Content -Path $EnvFile -Value $Content -Encoding utf8
    Write-Host "[0/3] Generated initial .env (SIYUAN_DATA_DIR=$DefaultSyData)" -ForegroundColor Green
}

Write-Host "[1/3] Checking Python virtual environment..." -ForegroundColor Cyan
$VenvPy = Join-Path $ProjectRoot "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $VenvPy)) {
    $Candidates = @("python", "python3", "py")
    $FoundPy = $null
    foreach ($c in $Candidates) {
        $cmd = Get-Command $c -ErrorAction SilentlyContinue
        if ($cmd -and ($cmd.Source -notmatch "WindowsApps")) {
            $FoundPy = $cmd.Source
            break
        }
    }
    if (-not $FoundPy) {
        throw "未找到可用的 Python 3.10+ 解释器，请先安装 Python 并勾选 Add to PATH。"
    }
    & $FoundPy -m venv (Join-Path $ProjectRoot "backend\.venv")
}

Write-Host "[2/3] Installing backend Python dependencies..." -ForegroundColor Cyan
& $VenvPy -m pip install --upgrade pip
& $VenvPy -m pip install -r (Join-Path $ProjectRoot "backend\requirements.txt")

$DistIndex = Join-Path $ProjectRoot "frontend\dist\index.html"
$NpmCmd = Get-Command "npm" -ErrorAction SilentlyContinue

if ((Test-Path $DistIndex) -and (-not $ForceFrontend)) {
    Write-Host "[3/3] Detected prebuilt frontend/dist bundle — skipping npm install (pass -ForceFrontend to rebuild from source)." -ForegroundColor Green
} elseif (-not $NpmCmd) {
    throw "当前缺少 frontend/dist 预编译产物且未检测到 Node.js/npm。请下载 Release 中的 prebuilt.zip 预构建包，或安装 Node.js 18+ 后重试。"
} else {
    Write-Host "[3/3] Installing frontend npm dependencies & building bundle..." -ForegroundColor Cyan
    Push-Location (Join-Path $ProjectRoot "frontend")
    try {
        $NpmArgs = @("install", "--cache", $env:npm_config_cache, "--no-audit", "--no-fund")
        if ($NpmRegistry.Trim()) {
            $NpmArgs += "--registry=$($NpmRegistry.Trim())"
        }
        & npm @NpmArgs
        npm run build
    } finally {
        Pop-Location
    }
}

Write-Host "`nSetup completed! Next steps:" -ForegroundColor Green
Write-Host "  1. Check .env (set SIYUAN_DATA_DIR and optional SIYUAN_API_TOKEN)"
Write-Host "  2. Run .\scripts\start-prod.ps1 to launch http://127.0.0.1:8765"
