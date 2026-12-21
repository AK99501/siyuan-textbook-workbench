$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Version = "v0.4.0"

# 强制缓存隔离于项目 .cache 目录
$env:npm_config_cache = Join-Path $ProjectRoot ".cache\npm"
$env:PYTHONPYCACHEPREFIX = Join-Path $ProjectRoot ".cache\pycache"
$env:TEMP = Join-Path $ProjectRoot ".cache\tmp"
$env:TMP = Join-Path $ProjectRoot ".cache\tmp"

$ReleaseDir = Join-Path $ProjectRoot "release"
if (Test-Path $ReleaseDir) {
    Remove-Item -Path $ReleaseDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null

Write-Host "[1/4] Building Frontend production bundle (React + PDF.js + KaTeX)..." -ForegroundColor Cyan
Push-Location (Join-Path $ProjectRoot "frontend")
try {
    npm run build
} finally {
    Pop-Location
}

Write-Host "[2/4] Building SiYuan Launcher Plugin bundle..." -ForegroundColor Cyan
Push-Location (Join-Path $ProjectRoot "plugin")
try {
    npm run build
} finally {
    Pop-Location
}

# 1. 思源标准插件包 package.zip
$PluginZip = Join-Path $ReleaseDir "package.zip"
Compress-Archive -Path (Join-Path $ProjectRoot "plugin\dist\*") -DestinationPath $PluginZip -Force

# 2. 预构建开箱即用发行包 (含源码 + frontend/dist + plugin/dist，严格排除 .env / .venv / node_modules / data)
Write-Host "[3/4] Assembling prebuilt release archive (strictly excluding .env, PDFs, caches)..." -ForegroundColor Cyan
$StageDir = Join-Path $ReleaseDir "_stage_prebuilt"
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

foreach ($topFile in @(".env.example", ".gitattributes", ".gitignore", "LICENSE", "README.md")) {
    $tp = Join-Path $ProjectRoot $topFile
    if (Test-Path $tp) {
        Copy-Item -Path $tp -Destination (Join-Path $StageDir $topFile) -Force
    }
}
Copy-Item -Path (Join-Path $ProjectRoot "docs") -Destination (Join-Path $StageDir "docs") -Recurse -Force
Copy-Item -Path (Join-Path $ProjectRoot "scripts") -Destination (Join-Path $StageDir "scripts") -Recurse -Force

# Backend (仅保留源码与 requirements.txt，排除 .venv / __pycache__)
$StageBackend = Join-Path $StageDir "backend"
New-Item -ItemType Directory -Force -Path $StageBackend | Out-Null
Copy-Item -Path (Join-Path $ProjectRoot "backend\requirements.txt") -Destination $StageBackend -Force
Copy-Item -Path (Join-Path $ProjectRoot "backend\app") -Destination (Join-Path $StageBackend "app") -Recurse -Force
Copy-Item -Path (Join-Path $ProjectRoot "backend\tests") -Destination (Join-Path $StageBackend "tests") -Recurse -Force
Get-ChildItem -Path $StageBackend -Recurse -Directory -Filter "__pycache__" | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

# Frontend (源码 + 预编译 dist，排除 node_modules)
$StageFrontend = Join-Path $StageDir "frontend"
New-Item -ItemType Directory -Force -Path $StageFrontend | Out-Null
foreach ($feItem in @("package.json", "package-lock.json", "tsconfig.json", "vite.config.ts", "index.html", "src", "dist")) {
    Copy-Item -Path (Join-Path $ProjectRoot "frontend\$feItem") -Destination (Join-Path $StageFrontend $feItem) -Recurse -Force
}

# Plugin (源码 + 预编译 dist，排除 node_modules)
$StagePlugin = Join-Path $StageDir "plugin"
New-Item -ItemType Directory -Force -Path $StagePlugin | Out-Null
foreach ($plItem in @("package.json", "package-lock.json", "tsconfig.json", "plugin.json", "build.mjs", "README.md", "README_en_US.md", "icon.png", "preview.png", "i18n", "src", "dist")) {
    $srcPath = Join-Path $ProjectRoot "plugin\$plItem"
    if (Test-Path $srcPath) {
        Copy-Item -Path $srcPath -Destination (Join-Path $StagePlugin $plItem) -Recurse -Force
    }
}

$PrebuiltZip = Join-Path $ReleaseDir "siyuan-textbook-workbench-$Version-prebuilt.zip"
Compress-Archive -Path (Join-Path $StageDir "*") -DestinationPath $PrebuiltZip -Force
Remove-Item -Path $StageDir -Recurse -Force

# 3. 纯净 Git 源码归档包
$SourceZip = Join-Path $ReleaseDir "siyuan-textbook-workbench-$Version-source.zip"
Push-Location $ProjectRoot
try {
    git archive --format=zip --output="$SourceZip" HEAD
} finally {
    Pop-Location
}

# 4. 自动化防泄密安全审计：检查所有生成的 zip 条目绝不含 .env / .pdf / .log / sessions
Write-Host "[4/4] Running automated secret & private-file audit on release archives..." -ForegroundColor Cyan
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($zipFile in @($PluginZip, $PrebuiltZip, $SourceZip)) {
    $archive = [System.IO.Compression.ZipFile]::OpenRead($zipFile)
    try {
        foreach ($entry in $archive.Entries) {
            if ($entry.FullName -match '(^|/)\.env$|(?i)\.pdf$|(?i)\.log$|data/sessions|data/cache') {
                throw "安全拦截：在压缩包 $zipFile 中检测到禁止发布的私密/缓存条目: $($entry.FullName)"
            }
        }
    } finally {
        $archive.Dispose()
    }
}

Write-Host "`nRelease packaging & security audit PASSED! Generated artifacts:" -ForegroundColor Green
Get-ChildItem $ReleaseDir -File | Select-Object Name, @{Name="SizeMB";Expression={[math]::Round($_.Length / 1MB, 2)}} | Format-Table -AutoSize
