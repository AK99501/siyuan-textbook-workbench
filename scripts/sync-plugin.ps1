param(
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

$env:npm_config_cache = Join-Path $ProjectRoot ".cache\npm"
$env:TEMP = Join-Path $ProjectRoot ".cache\tmp"
$env:TMP = Join-Path $ProjectRoot ".cache\tmp"

# 从根目录 .env 读取 SIYUAN_DATA_DIR
$EnvFile = Join-Path $ProjectRoot ".env"
$SiyuanDataDir = Join-Path $env:USERPROFILE "SiYuan\data"
if (Test-Path $EnvFile) {
    foreach ($line in Get-Content $EnvFile) {
        if ($line -match "^\s*SIYUAN_DATA_DIR\s*=\s*(.+)$") {
            $SiyuanDataDir = $Matches[1].Trim()
        }
    }
}

$DistDir = Join-Path $ProjectRoot "plugin\dist"
$DistIndexJs = Join-Path $DistDir "index.js"
$NpmCmd = Get-Command "npm" -ErrorAction SilentlyContinue

if ($SkipBuild -or ((Test-Path $DistIndexJs) -and (-not $NpmCmd))) {
    if (-not (Test-Path $DistIndexJs)) {
        throw "未找到预编译插件产物 $DistIndexJs。请使用 prebuilt.zip 预构建包，或在安装 Node.js 18+ 后去掉 -SkipBuild 参数执行编译。"
    }
    Write-Host "[1/2] Skipping plugin build (using existing prebuilt plugin/dist bundle)..." -ForegroundColor Green
} elseif (-not $NpmCmd) {
    throw "未找到预编译插件产物 $DistIndexJs 且本机未检测到 Node.js/npm。请下载 prebuilt.zip / package.zip 或安装 Node.js 18+ 后重试。"
} else {
    Write-Host "[1/2] Building SiYuan Launcher Plugin (tsc + esbuild)..." -ForegroundColor Cyan
    Push-Location (Join-Path $ProjectRoot "plugin")
    try {
        npm run build
    } finally {
        Pop-Location
    }
}

$TargetPluginDir = Join-Path $SiyuanDataDir "plugins\siyuan-textbook-workbench"
$IndexKb = [math]::Max(0.1, [math]::Round((Get-Item $DistIndexJs).Length / 1KB, 1))
$TotalBytes = (Get-ChildItem -Path $DistDir -Recurse -File | Measure-Object -Property Length -Sum).Sum
$TotalKb = [math]::Max(0.1, [math]::Round($TotalBytes / 1KB, 1))

Write-Host "[2/2] Syncing compiled plugin bundle (index.js ${IndexKb}KB, total ${TotalKb}KB) to $TargetPluginDir ..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $TargetPluginDir | Out-Null
Copy-Item -Path (Join-Path $DistDir "*") -Destination $TargetPluginDir -Recurse -Force

Write-Host "Plugin synced successfully to: $TargetPluginDir" -ForegroundColor Green
Write-Host "Tip: In SiYuan Desktop, go to「设置 -> 集市 -> 已下载 -> 插件」to enable '非线性数学教材阅读工作台' (first time), or press F5 / reload UI after updates." -ForegroundColor Yellow
