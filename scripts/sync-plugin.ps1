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

Write-Host "[1/2] Building SiYuan Launcher Plugin (tsc + esbuild)..." -ForegroundColor Cyan
Push-Location (Join-Path $ProjectRoot "plugin")
try {
    npm run build
} finally {
    Pop-Location
}

$DistDir = Join-Path $ProjectRoot "plugin\dist"
$TargetPluginDir = Join-Path $SiyuanDataDir "plugins\siyuan-textbook-workbench"

Write-Host "[2/2] Syncing compiled plugin bundle (~25KB) to $TargetPluginDir ..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $TargetPluginDir | Out-Null
Copy-Item -Path (Join-Path $DistDir "*") -Destination $TargetPluginDir -Recurse -Force

Write-Host "Plugin synced successfully to: $TargetPluginDir" -ForegroundColor Green
Write-Host "Tip: In SiYuan Desktop, go to「设置 -> 集市 -> 已下载 -> 插件」to enable '非线性数学教材阅读工作台' (first time), or press F5 / reload UI after updates." -ForegroundColor Yellow
