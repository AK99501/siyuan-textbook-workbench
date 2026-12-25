$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Version = "v0.5.0"

# 强制缓存隔离于项目 .cache 目录（绝不向 C: 盘写缓存或临时文件）
$env:npm_config_cache = Join-Path $ProjectRoot ".cache\npm"
$env:PYTHONPYCACHEPREFIX = Join-Path $ProjectRoot ".cache\pycache"
$env:TEMP = Join-Path $ProjectRoot ".cache\tmp"
$env:TMP = Join-Path $ProjectRoot ".cache\tmp"

foreach ($cacheDir in @($env:npm_config_cache, $env:PYTHONPYCACHEPREFIX, $env:TEMP)) {
    New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

# 审计拦截正则（修复边界：精确拦截 data/sessions、data/cache 目录本身及子路径，放行 data/cache.txt）
$ForbiddenEntryPattern = '(^|[\\/])\.env(\.local)?$|(?i)\.pdf$|(?i)\.log$|(^|[\\/])data[\\/](sessions|cache)([\\/]|$)'

function Test-ForbiddenRegexSelfCheck {
    $MustAllow = @(
        "data/cache.txt",
        "siyuan-textbook-workbench-$Version-linux/data/cache.txt",
        "frontend/src/data_cache_helper.ts",
        "README.md",
        "scripts/start-prod.sh"
    )
    $MustBlock = @(
        "data/cache/meta.json",
        "data\sessions\s1.json",
        "data/cache",
        "data\sessions",
        "siyuan-textbook-workbench-$Version-linux/data/cache/meta.json",
        "siyuan-textbook-workbench-$Version-macos/data/sessions/s1.json",
        ".env",
        "siyuan-textbook-workbench-$Version-linux/.env.local",
        "data/samples/book.PDF",
        ".cache/backend.log"
    )
    foreach ($okEntry in $MustAllow) {
        if ($okEntry -match $ForbiddenEntryPattern) {
            throw "审计正则自检失败：本应放行的条目被误拦截: $okEntry"
        }
    }
    foreach ($badEntry in $MustBlock) {
        if (-not ($badEntry -match $ForbiddenEntryPattern)) {
            throw "审计正则自检失败：本应拦截的条目未被命中: $badEntry"
        }
    }
    Write-Host "[0/6] Audit regex boundary self-check PASSED (data/cache.txt allowed; data/cache/* & data\sessions\* blocked)." -ForegroundColor Green
}

function Find-PackagerPython {
    $VenvPy = Join-Path $ProjectRoot "backend\.venv\Scripts\python.exe"
    if (Test-Path $VenvPy) {
        return $VenvPy
    }
    foreach ($cand in @("python", "python3", "py")) {
        $cmd = Get-Command $cand -ErrorAction SilentlyContinue
        if ($cmd -and ($cmd.Source -notmatch "WindowsApps")) {
            return $cmd.Source
        }
    }
    throw "未找到可用于生成 Unix .tar.gz（0755 权限）的 Python 解释器，请先运行 scripts\setup.ps1。"
}

function New-PosixZipFromDirectory {
    param(
        [Parameter(Mandatory = $true)][string]$SourceDir,
        [Parameter(Mandatory = $true)][string]$DestinationZip
    )
    if (Test-Path $DestinationZip) {
        Remove-Item -Path $DestinationZip -Force
    }
    $resolvedRoot = (Resolve-Path $SourceDir).Path.TrimEnd('\', '/')
    $zipArchive = [System.IO.Compression.ZipFile]::Open(
        $DestinationZip,
        [System.IO.Compression.ZipArchiveMode]::Create
    )
    try {
        $files = Get-ChildItem -Path $resolvedRoot -Recurse -File -Force | Sort-Object FullName
        foreach ($file in $files) {
            $relPath = $file.FullName.Substring($resolvedRoot.Length).TrimStart('\', '/')
            # 强制将所有 zip 条目路径分隔符规范化为正斜杠 /，保障跨平台解压兼容性
            $posixEntryName = $relPath.Replace('\', '/')
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $zipArchive,
                $file.FullName,
                $posixEntryName,
                [System.IO.Compression.CompressionLevel]::Optimal
            )
        }
    } finally {
        $zipArchive.Dispose()
    }
}

function Write-Utf8LfFile {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content
    )
    $normalized = $Content.Replace("`r`n", "`n").Replace("`r", "`n")
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $normalized, $utf8NoBom)
}

function Get-PlatformEnvExample {
    param(
        [Parameter(Mandatory = $true)][ValidateSet("windows", "linux", "macos")][string]$Platform
    )
    if ($Platform -eq "windows") {
        return @'
# 思源笔记工作空间 data 目录（用于安全只读加载 assets/*.pdf）
SIYUAN_DATA_DIR=C:\Users\<your-name>\SiYuan\data

# 思源本地内核 HTTP API 地址（首个启动的工作空间除随机端口外固定监听 6806）
SIYUAN_API_URL=http://127.0.0.1:6806

# 思源 API Token（请从思源「设置 -> 关于 -> API token」复制填入 .env）
SIYUAN_API_TOKEN=

# 本地 Python 中间层监听配置
BACKEND_HOST=127.0.0.1
BACKEND_PORT=8765

# [可选] 思源 SQL 批量查询默认安全上限（触及上限时前端将给出显式提示）
# SIYUAN_OBJECT_LIST_LIMIT=2000
# SIYUAN_GLOBAL_SEARCH_LIMIT=500
# SIYUAN_DEPENDENTS_LIMIT=200
# SIYUAN_BACKLINKS_LIMIT=100

# [可选扩展点] 本地公式 OCR (pix2tex_http) 与本地大模型推导助教 (openai_compatible / Ollama)
# 默认采用内置零依赖实现 (pymupdf_heuristic / template_heuristic)
# EXT_OCR_PROVIDER=pymupdf_heuristic
# EXT_OCR_ENDPOINT=http://127.0.0.1:8502/predict
# EXT_LLM_PROVIDER=template_heuristic
# EXT_LLM_BASE_URL=http://127.0.0.1:11434/v1
# EXT_LLM_MODEL=qwen2.5-math:7b
'@
    }
    if ($Platform -eq "linux") {
        return @'
# ============================================================================
# [实验性 / 待实机验证] Linux 预构建发行包配置模板 (v0.5.0)
# 建议先在测试笔记本中试用；若使用 Flatpak / Snap / 受限 AppImage 版思源，
# 沙箱可能限制子进程自动拉起与 siyuan:// 回跳，建议在宿主机终端手动运行：
#   sh scripts/start-prod.sh
# ============================================================================

# 请填写本机真实的思源工作空间 data 目录（可在思源「设置 -> 关于 -> 工作空间路径」查看）
# 常见路径示例：/home/<your-name>/SiYuan/data 或 /home/<your-name>/.config/SiYuan/data
SIYUAN_DATA_DIR=/home/<your-name>/SiYuan/data

# 思源本地内核 HTTP API 地址（首个启动的工作空间除随机端口外固定监听 6806）
SIYUAN_API_URL=http://127.0.0.1:6806

# 思源 API Token（请从思源「设置 -> 关于 -> API token」复制填入 .env）
SIYUAN_API_TOKEN=

# 本地 Python 中间层监听配置
BACKEND_HOST=127.0.0.1
BACKEND_PORT=8765

# [可选] 思源 SQL 批量查询默认安全上限（触及上限时前端将给出显式提示）
# SIYUAN_OBJECT_LIST_LIMIT=2000
# SIYUAN_GLOBAL_SEARCH_LIMIT=500
# SIYUAN_DEPENDENTS_LIMIT=200
# SIYUAN_BACKLINKS_LIMIT=100

# [可选扩展点] 本地公式 OCR (pix2tex_http) 与本地大模型推导助教 (openai_compatible / Ollama)
# EXT_OCR_PROVIDER=pymupdf_heuristic
# EXT_OCR_ENDPOINT=http://127.0.0.1:8502/predict
# EXT_LLM_PROVIDER=template_heuristic
# EXT_LLM_BASE_URL=http://127.0.0.1:11434/v1
# EXT_LLM_MODEL=qwen2.5-math:7b
'@
    }
    return @'
# ============================================================================
# [实验性 / 待实机验证] macOS 预构建发行包配置模板 (v0.5.0)
# 建议先在测试笔记本中试用；若从 Finder / Dock 图形界面启动思源，
# scripts/setup.sh 与 scripts/start-prod.sh 会自动探测 /opt/homebrew/bin 与 /usr/local/bin。
# ============================================================================

# 请填写本机真实的思源工作空间 data 目录（可在思源「设置 -> 关于 -> 工作空间路径」查看）
# 常见路径示例：/Users/<your-name>/SiYuan/data 或 /Users/<your-name>/Documents/SiYuan/data
SIYUAN_DATA_DIR=/Users/<your-name>/SiYuan/data

# 思源本地内核 HTTP API 地址（首个启动的工作空间除随机端口外固定监听 6806）
SIYUAN_API_URL=http://127.0.0.1:6806

# 思源 API Token（请从思源「设置 -> 关于 -> API token」复制填入 .env）
SIYUAN_API_TOKEN=

# 本地 Python 中间层监听配置
BACKEND_HOST=127.0.0.1
BACKEND_PORT=8765

# [可选] 思源 SQL 批量查询默认安全上限（触及上限时前端将给出显式提示）
# SIYUAN_OBJECT_LIST_LIMIT=2000
# SIYUAN_GLOBAL_SEARCH_LIMIT=500
# SIYUAN_DEPENDENTS_LIMIT=200
# SIYUAN_BACKLINKS_LIMIT=100

# [可选扩展点] 本地公式 OCR (pix2tex_http) 与本地大模型推导助教 (openai_compatible / Ollama)
# EXT_OCR_PROVIDER=pymupdf_heuristic
# EXT_OCR_ENDPOINT=http://127.0.0.1:8502/predict
# EXT_LLM_PROVIDER=template_heuristic
# EXT_LLM_BASE_URL=http://127.0.0.1:11434/v1
# EXT_LLM_MODEL=qwen2.5-math:7b
'@
}

function Copy-CommonPrebuiltPayload {
    param(
        [Parameter(Mandatory = $true)][string]$StageDir,
        [Parameter(Mandatory = $true)][ValidateSet("windows", "linux", "macos")][string]$Platform,
        [Parameter(Mandatory = $true)][string[]]$AllowedScripts
    )
    New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

    foreach ($topFile in @(".gitattributes", ".gitignore", "LICENSE", "README.md")) {
        $tp = Join-Path $ProjectRoot $topFile
        if (Test-Path $tp) {
            Copy-Item -Path $tp -Destination (Join-Path $StageDir $topFile) -Force
        }
    }

    # 写入平台专属 .env.example（Linux / macOS 强制 LF，无 Windows 路径占位符）
    $EnvContent = Get-PlatformEnvExample -Platform $Platform
    if ($Platform -eq "windows") {
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText((Join-Path $StageDir ".env.example"), $EnvContent, $utf8NoBom)
    } else {
        Write-Utf8LfFile -Path (Join-Path $StageDir ".env.example") -Content $EnvContent
    }

    Copy-Item -Path (Join-Path $ProjectRoot "docs") -Destination (Join-Path $StageDir "docs") -Recurse -Force

    # Scripts (按平台白名单精确筛选，不混入其他系统脚本或维护者发包脚本)
    $StageScripts = Join-Path $StageDir "scripts"
    New-Item -ItemType Directory -Force -Path $StageScripts | Out-Null
    foreach ($scName in $AllowedScripts) {
        $scSrc = Join-Path $ProjectRoot "scripts\$scName"
        if (-not (Test-Path $scSrc)) {
            throw "缺少平台必需脚本: $scSrc"
        }
        $scDst = Join-Path $StageScripts $scName
        if ($scName.EndsWith(".sh")) {
            $rawSh = [System.IO.File]::ReadAllText($scSrc, [System.Text.Encoding]::UTF8)
            Write-Utf8LfFile -Path $scDst -Content $rawSh
        } else {
            Copy-Item -Path $scSrc -Destination $scDst -Force
        }
    }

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
}

Test-ForbiddenRegexSelfCheck
$PackagerPy = Find-PackagerPython

$ReleaseDir = Join-Path $ProjectRoot "release"
if (Test-Path $ReleaseDir) {
    Remove-Item -Path $ReleaseDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null

Write-Host "[1/6] Building Frontend production bundle (React + PDF.js + KaTeX)..." -ForegroundColor Cyan
Push-Location (Join-Path $ProjectRoot "frontend")
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "frontend npm run build failed" }
} finally {
    Pop-Location
}

Write-Host "[2/6] Building SiYuan Launcher Plugin bundle..." -ForegroundColor Cyan
Push-Location (Join-Path $ProjectRoot "plugin")
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "plugin npm run build failed" }
} finally {
    Pop-Location
}

# 1. 通用思源标准插件包 package.zip（必须平铺于根目录，统一正斜杠条目）
Write-Host "[3/6] Packaging universal SiYuan plugin package.zip (flat root)..." -ForegroundColor Cyan
$PluginZip = Join-Path $ReleaseDir "package.zip"
New-PosixZipFromDirectory -SourceDir (Join-Path $ProjectRoot "plugin\dist") -DestinationZip $PluginZip

# 2. 拆分三大平台预构建发行包（共享同一份 frontend/dist 与 plugin/dist）
Write-Host "[4/6] Assembling Windows / Linux / macOS prebuilt archives..." -ForegroundColor Cyan

# 2a. Windows prebuilt zip (平铺根目录，与 v0.4.1 一致)
$StageWin = Join-Path $ReleaseDir "_stage_windows"
Copy-CommonPrebuiltPayload -StageDir $StageWin -Platform "windows" -AllowedScripts @(
    "setup.ps1", "sync-plugin.ps1", "start-prod.ps1", "start-backend.cmd", "dev.ps1"
)
$WinPrebuiltZip = Join-Path $ReleaseDir "siyuan-textbook-workbench-$Version-windows-prebuilt.zip"
New-PosixZipFromDirectory -SourceDir $StageWin -DestinationZip $WinPrebuiltZip
Remove-Item -Path $StageWin -Recurse -Force

# 2b. Linux & macOS prebuilt .tar.gz（外层包裹顶层目录 + Python tarfile 写入 .sh 0755 权限与 LF 换行）
$LinuxTopDir = "siyuan-textbook-workbench-$Version-linux"
$MacTopDir = "siyuan-textbook-workbench-$Version-macos"
$StageLinux = Join-Path $ReleaseDir "_stage_linux"
$StageMac = Join-Path $ReleaseDir "_stage_macos"

Copy-CommonPrebuiltPayload -StageDir $StageLinux -Platform "linux" -AllowedScripts @(
    "setup.sh", "sync-plugin.sh", "start-prod.sh"
)
Copy-CommonPrebuiltPayload -StageDir $StageMac -Platform "macos" -AllowedScripts @(
    "setup.sh", "sync-plugin.sh", "start-prod.sh"
)

$LinuxTarGz = Join-Path $ReleaseDir "siyuan-textbook-workbench-$Version-linux-prebuilt.tar.gz"
$MacTarGz = Join-Path $ReleaseDir "siyuan-textbook-workbench-$Version-macos-prebuilt.tar.gz"

$TarHelperPy = Join-Path $env:TEMP "_gem_tar_builder.py"
$TarHelperCode = @'
import io
import os
import pathlib
import sys
import tarfile

src_dir = pathlib.Path(sys.argv[1]).resolve()
dest_tar = pathlib.Path(sys.argv[2]).resolve()
top_prefix = sys.argv[3].strip("/")

LF_EXTS = {".sh", ".py", ".ts", ".tsx", ".js", ".mjs", ".css", ".html", ".json", ".md", ".txt", ".yml", ".yaml", ".example"}

def build_tar_gz() -> None:
    if dest_tar.exists():
        dest_tar.unlink()
    with tarfile.open(dest_tar, mode="w:gz", format=tarfile.PAX_FORMAT) as tf:
        # 显式添加顶层目录条目（0755）
        root_ti = tarfile.TarInfo(name=top_prefix)
        root_ti.type = tarfile.DIRTYPE
        root_ti.mode = 0o755
        root_ti.uid = 0
        root_ti.gid = 0
        root_ti.uname = "root"
        root_ti.gname = "root"
        tf.addfile(root_ti)

        added_dirs = {top_prefix}
        all_paths = sorted(src_dir.rglob("*"), key=lambda p: p.as_posix())
        for p in all_paths:
            rel_posix = p.relative_to(src_dir).as_posix()
            arcname = f"{top_prefix}/{rel_posix}"
            if p.is_dir():
                if arcname not in added_dirs:
                    di = tarfile.TarInfo(name=arcname)
                    di.type = tarfile.DIRTYPE
                    di.mode = 0o755
                    di.uid = 0
                    di.gid = 0
                    di.uname = "root"
                    di.gname = "root"
                    di.mtime = int(p.stat().st_mtime)
                    tf.addfile(di)
                    added_dirs.add(arcname)
                continue

            raw = p.read_bytes()
            if p.suffix.lower() == ".sh" or p.name == ".env.example":
                raw = raw.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
            elif p.suffix.lower() in LF_EXTS and b"\x00" not in raw:
                raw = raw.replace(b"\r\n", b"\n")

            fi = tarfile.TarInfo(name=arcname)
            fi.size = len(raw)
            fi.mode = 0o755 if p.suffix.lower() == ".sh" else 0o644
            fi.uid = 0
            fi.gid = 0
            fi.uname = "root"
            fi.gname = "root"
            fi.mtime = int(p.stat().st_mtime)
            tf.addfile(fi, io.BytesIO(raw))

build_tar_gz()
'@
Write-Utf8LfFile -Path $TarHelperPy -Content $TarHelperCode
try {
    & $PackagerPy $TarHelperPy $StageLinux $LinuxTarGz $LinuxTopDir
    if ($LASTEXITCODE -ne 0) { throw "Failed to create Linux tar.gz" }
    & $PackagerPy $TarHelperPy $StageMac $MacTarGz $MacTopDir
    if ($LASTEXITCODE -ne 0) { throw "Failed to create macOS tar.gz" }
} finally {
    Remove-Item -Path $TarHelperPy -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $StageLinux -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $StageMac -Recurse -Force -ErrorAction SilentlyContinue
}

# 3. 纯净 Git 源码归档包（包含全部平台脚本）
Write-Host "[5/6] Exporting clean Git source archive (HEAD)..." -ForegroundColor Cyan
$SourceZip = Join-Path $ReleaseDir "siyuan-textbook-workbench-$Version-source.zip"
Push-Location $ProjectRoot
try {
    $dirty = git status --porcelain
    if ($dirty) {
        $dirtyCount = ($dirty | Measure-Object).Count
        Write-Host "========================================================================" -ForegroundColor Yellow
        Write-Warning "检测到 Git 工作区存在 $dirtyCount 处未提交改动！source.zip 仅基于最新提交 HEAD 导出，可能不包含当前未提交改动（过期源码包风险）。正式发布前请先 git commit 后再重跑打包。"
        Write-Host "========================================================================" -ForegroundColor Yellow
    }
    git archive --format=zip --output="$SourceZip" HEAD
    if ($LASTEXITCODE -ne 0) { throw "git archive failed" }
} finally {
    Pop-Location
}

# 4. 全量自动化防泄密、路径分隔符、权限位与 LF 换行审计
Write-Host "[6/6] Running automated secret, POSIX path, 0755 mode & LF audit on all 5 release archives..." -ForegroundColor Cyan

# 4a. 审计所有 ZIP 压缩包
foreach ($zipFile in @($PluginZip, $WinPrebuiltZip, $SourceZip)) {
    $archive = [System.IO.Compression.ZipFile]::OpenRead($zipFile)
    try {
        $entryNames = New-Object System.Collections.Generic.HashSet[string]
        foreach ($entry in $archive.Entries) {
            [void]$entryNames.Add($entry.FullName)
            if ($entry.FullName.Contains('\')) {
                throw "跨平台路径拦截：在压缩包 $zipFile 中检测到反斜杠条目: $($entry.FullName)"
            }
            if ($entry.FullName -match $ForbiddenEntryPattern) {
                throw "安全拦截：在压缩包 $zipFile 中检测到禁止发布的私密/缓存条目: $($entry.FullName)"
            }
            if ($zipFile -eq $WinPrebuiltZip) {
                if ($entry.FullName -match '^scripts/.*\.sh$') {
                    throw "平台隔离拦截：Windows 预构建包不应包含 Unix 脚本: $($entry.FullName)"
                }
                if ($entry.FullName -eq 'scripts/package-release.ps1') {
                    throw "平台隔离拦截：Windows 预构建包不应包含维护者发包脚本: $($entry.FullName)"
                }
                if ($entry.FullName -match '^scripts/.*\.(ps1|cmd)$') {
                    $stream = $entry.Open()
                    try {
                        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
                        $txt = $reader.ReadToEnd()
                    } finally {
                        $stream.Dispose()
                    }
                    if ($txt.Replace("`r`n", "").Contains("`n")) {
                        throw "Windows 换行拦截：检测到非 CRLF 换行脚本: $($entry.FullName)"
                    }
                }
            }
        }
        if ($zipFile -eq $PluginZip) {
            foreach ($mustRoot in @("plugin.json", "index.js", "index.css")) {
                if (-not $entryNames.Contains($mustRoot)) {
                    throw "插件包结构拦截：package.zip 根目录缺少 $mustRoot（禁止外层套目录）"
                }
            }
        }
        if ($zipFile -eq $WinPrebuiltZip) {
            foreach ($mustWin in @("README.md", ".env.example", "scripts/setup.ps1", "scripts/sync-plugin.ps1", "scripts/start-prod.ps1", "scripts/start-backend.cmd", "scripts/dev.ps1")) {
                if (-not $entryNames.Contains($mustWin)) {
                    throw "Windows 预构建包缺少必需平铺文件: $mustWin"
                }
            }
        }
    } finally {
        $archive.Dispose()
    }
}

# 4b. 审计所有 .tar.gz 压缩包（防泄密 + 无反斜杠 + 外层顶层目录 + .sh 0755 权限 + .sh 纯 LF + 无 Windows 占位符）
$TarAuditPy = Join-Path $env:TEMP "_gem_tar_audit.py"
$TarAuditCode = @'
import re
import sys
import tarfile

FORBIDDEN_RE = re.compile(
    r"(^|[\\/])\.env(\.local)?$|\.(?:pdf|log)$|(^|[\\/])data[\\/](sessions|cache)([\\/]|$)",
    re.IGNORECASE,
)

# 再次在 Python 审计器内做一次正则边界自测
assert not FORBIDDEN_RE.search("data/cache.txt"), "data/cache.txt should be allowed"
assert FORBIDDEN_RE.search("data/cache/meta.json"), "data/cache/meta.json should be blocked"
assert FORBIDDEN_RE.search(r"data\sessions\s1.json"), r"data\sessions\s1.json should be blocked"

def audit_tar(tar_path: str, expected_top: str) -> None:
    found_sh = set()
    found_env_example = False
    with tarfile.open(tar_path, mode="r:gz") as tf:
        members = tf.getmembers()
        if not members:
            raise AssertionError(f"Empty archive: {tar_path}")
        for m in members:
            name = m.name
            if "\\" in name:
                raise AssertionError(f"Backslash entry detected in {tar_path}: {name}")
            if not (name == expected_top or name.startswith(expected_top + "/")):
                raise AssertionError(f"Missing top-level wrapper '{expected_top}/' in {tar_path}: {name}")
            if FORBIDDEN_RE.search(name):
                raise AssertionError(f"Forbidden secret/cache entry in {tar_path}: {name}")
            if m.isfile():
                rel = name[len(expected_top) + 1 :]
                if rel.startswith("scripts/") and (rel.endswith(".ps1") or rel.endswith(".cmd")):
                    raise AssertionError(f"Windows script leaked into Unix tarball {tar_path}: {name}")
                if rel.endswith(".sh"):
                    found_sh.add(rel)
                    mode_bits = m.mode & 0o777
                    if mode_bits != 0o755:
                        raise AssertionError(f"Shell script missing 0755 mode in {tar_path}: {name} (got {oct(mode_bits)})")
                    f = tf.extractfile(m)
                    data = f.read() if f else b""
                    if b"\r" in data:
                        raise AssertionError(f"CRLF detected in shell script {tar_path}: {name}")
                if rel == ".env.example":
                    found_env_example = True
                    f = tf.extractfile(m)
                    text = (f.read() if f else b"").decode("utf-8")
                    if "C:\\" in text:
                        raise AssertionError(f"Windows C:\\ path leaked into {tar_path} .env.example")
                    if "实验性" not in text:
                        raise AssertionError(f"Missing experimental notice in {tar_path} .env.example")
                    if "\r" in text:
                        raise AssertionError(f"CRLF detected in {tar_path} .env.example")

    required_sh = {"scripts/setup.sh", "scripts/sync-plugin.sh", "scripts/start-prod.sh"}
    missing = required_sh - found_sh
    if missing:
        raise AssertionError(f"Missing required .sh scripts in {tar_path}: {sorted(missing)}")
    if not found_env_example:
        raise AssertionError(f"Missing .env.example in {tar_path}")
    print(f"  [TAR AUDIT OK] {tar_path} (top={expected_top}/, scripts={sorted(found_sh)} @ 0755 LF)")

for idx in range(1, len(sys.argv), 2):
    audit_tar(sys.argv[idx], sys.argv[idx + 1])
'@
Write-Utf8LfFile -Path $TarAuditPy -Content $TarAuditCode
try {
    & $PackagerPy $TarAuditPy $LinuxTarGz $LinuxTopDir $MacTarGz $MacTopDir
    if ($LASTEXITCODE -ne 0) { throw "Tarball security/permission audit failed" }
} finally {
    Remove-Item -Path $TarAuditPy -Force -ErrorAction SilentlyContinue
}

Write-Host "`nRelease packaging & security audit PASSED! Generated 5 artifacts:" -ForegroundColor Green
Get-ChildItem $ReleaseDir -File | Sort-Object Name | Select-Object Name, @{Name="SizeMB";Expression={[math]::Round($_.Length / 1MB, 2)}} | Format-Table -AutoSize
