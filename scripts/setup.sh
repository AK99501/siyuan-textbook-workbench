#!/usr/bin/env sh
# [实验性 / 待实机验证] Linux & macOS 环境初始化脚本（仅负责创建虚拟环境、安装依赖与初始化 .env）
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PROJECT_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"

FORCE_FRONTEND=0
NPM_REGISTRY=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --force-frontend)
      FORCE_FRONTEND=1
      shift
      ;;
    --npm-registry)
      if [ "$#" -lt 2 ]; then
        printf '[错误] --npm-registry 缺少参数值\n' >&2
        exit 1
      fi
      NPM_REGISTRY="$2"
      shift 2
      ;;
    --npm-registry=*)
      NPM_REGISTRY="${1#--npm-registry=}"
      shift
      ;;
    -h|--help)
      cat <<'EOF'
用法: sh scripts/setup.sh [--force-frontend] [--npm-registry <url>]

选项:
  --force-frontend        强制重新安装前端 npm 依赖并编译 frontend/dist
  --npm-registry <url>    可选：指定 npm 镜像源地址
EOF
      exit 0
      ;;
    *)
      printf '[错误] 未知参数: %s（使用 --help 查看用法）\n' "$1" >&2
      exit 1
      ;;
  esac
done

# 补充常见 macOS Homebrew / MacPorts / Unix 路径，兼容 GUI 与非登录 shell
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin:$HOME/.local/bin:$HOME/.pyenv/shims"

# 将包管理与运行期缓存严格隔离在项目 .cache 目录内
export PIP_CACHE_DIR="$PROJECT_ROOT/.cache/pip"
export npm_config_cache="$PROJECT_ROOT/.cache/npm"
export PYTHONPYCACHEPREFIX="$PROJECT_ROOT/.cache/pycache"
export TMPDIR="$PROJECT_ROOT/.cache/tmp"

mkdir -p \
  "$PIP_CACHE_DIR" \
  "$npm_config_cache" \
  "$PYTHONPYCACHEPREFIX" \
  "$TMPDIR" \
  "$PROJECT_ROOT/data/cache" \
  "$PROJECT_ROOT/data/samples" \
  "$PROJECT_ROOT/data/sessions"

check_python_310() {
  _py="$1"
  [ -n "$_py" ] && [ -x "$_py" ] || return 1
  "$_py" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)' >/dev/null 2>&1
}

find_python3() {
  for _name in python3 python; do
    _cmd="$(command -v "$_name" 2>/dev/null || true)"
    if check_python_310 "$_cmd"; then
      printf '%s' "$_cmd"
      return 0
    fi
  done

  for _cand in \
    /opt/homebrew/bin/python3 \
    /usr/local/bin/python3 \
    /opt/local/bin/python3 \
    /usr/bin/python3
  do
    if check_python_310 "$_cand"; then
      printf '%s' "$_cand"
      return 0
    fi
  done

  return 1
}

OS_NAME="$(uname -s 2>/dev/null || printf 'Unix')"
printf '[实验性支持] 正在为 %s 初始化 SiYuan Textbook Workbench 环境...\n' "$OS_NAME"

FOUND_PY="$(find_python3 || true)"
if [ -z "$FOUND_PY" ]; then
  printf '[错误] 未找到可用的 Python 3.10+ 解释器（已探测 PATH、/opt/homebrew/bin、/usr/local/bin、/usr/bin）。\n' >&2
  if [ "$OS_NAME" = "Darwin" ]; then
    printf '  macOS 建议安装: brew install python@3.11\n' >&2
  else
    printf '  Linux (Debian/Ubuntu) 建议安装: sudo apt update && sudo apt install -y python3 python3-venv python3-pip\n' >&2
  fi
  exit 1
fi

# 0. 若尚未创建 .env，自动初始化并写入当前平台默认 SIYUAN_DATA_DIR（绝不残留 C:\Users\...）
ENV_FILE="$PROJECT_ROOT/.env"
ENV_EXAMPLE="$PROJECT_ROOT/.env.example"

detect_default_siyuan_data_dir() {
  if [ -n "${SIYUAN_DATA_DIR:-}" ]; then
    printf '%s' "$SIYUAN_DATA_DIR"
    return 0
  fi

  if [ "$OS_NAME" = "Darwin" ]; then
    for _dir in \
      "$HOME/SiYuan/data" \
      "$HOME/Documents/SiYuan/data" \
      "$HOME/Library/Application Support/SiYuan/data"
    do
      if [ -d "$_dir" ]; then
        printf '%s' "$_dir"
        return 0
      fi
    done
    printf '%s' "$HOME/SiYuan/data"
  else
    for _dir in \
      "$HOME/SiYuan/data" \
      "$HOME/.config/SiYuan/data" \
      "$HOME/Documents/SiYuan/data"
    do
      if [ -d "$_dir" ]; then
        printf '%s' "$_dir"
        return 0
      fi
    done
    printf '%s' "$HOME/SiYuan/data"
  fi
}

if [ ! -f "$ENV_FILE" ]; then
  DEFAULT_SY_DATA="$(detect_default_siyuan_data_dir)"
  "$FOUND_PY" - "$ENV_EXAMPLE" "$ENV_FILE" "$DEFAULT_SY_DATA" <<'PYEOF'
import pathlib, re, sys

example_path = pathlib.Path(sys.argv[1])
env_path = pathlib.Path(sys.argv[2])
sy_data = sys.argv[3]

if example_path.is_file():
    text = example_path.read_text(encoding="utf-8").replace("\r\n", "\n")
    if re.search(r"^\s*SIYUAN_DATA_DIR\s*=", text, flags=re.MULTILINE):
        text = re.sub(
            r"^\s*SIYUAN_DATA_DIR\s*=.*$",
            lambda _m: f"SIYUAN_DATA_DIR={sy_data}",
            text,
            count=1,
            flags=re.MULTILINE,
        )
    else:
        text = f"SIYUAN_DATA_DIR={sy_data}\n" + text
else:
    text = (
        f"SIYUAN_DATA_DIR={sy_data}\n"
        "SIYUAN_API_URL=http://127.0.0.1:6806\n"
        "SIYUAN_API_TOKEN=\n"
        "BACKEND_HOST=127.0.0.1\n"
        "BACKEND_PORT=8765\n"
    )

env_path.write_text(text, encoding="utf-8", newline="\n")
PYEOF
  printf '[0/3] Generated initial .env (SIYUAN_DATA_DIR=%s)\n' "$DEFAULT_SY_DATA"
  if [ ! -d "$DEFAULT_SY_DATA" ]; then
    printf '[提示] 目录 %s 尚未存在，请打开 .env 将 SIYUAN_DATA_DIR 修改为思源「设置 -> 关于 -> 工作空间路径」下的真实 data 目录。\n' "$DEFAULT_SY_DATA"
  fi
fi

# 1. 创建或复用 Python 虚拟环境
printf '[1/3] Checking Python virtual environment (%s)...\n' "$FOUND_PY"
VENV_DIR="$PROJECT_ROOT/backend/.venv"
VENV_PY="$VENV_DIR/bin/python"
if [ ! -x "$VENV_PY" ]; then
  if ! "$FOUND_PY" -m venv "$VENV_DIR"; then
    printf '[错误] 创建虚拟环境失败。若在 Debian/Ubuntu 上请先安装 python3-venv。\n' >&2
    exit 1
  fi
fi

# 2. 安装后端 Python 依赖
printf '[2/3] Installing backend Python dependencies...\n'
"$VENV_PY" -m pip install --upgrade pip
"$VENV_PY" -m pip install -r "$PROJECT_ROOT/backend/requirements.txt"

# 3. 预构建前端免编译检查
DIST_INDEX="$PROJECT_ROOT/frontend/dist/index.html"
NPM_CMD="$(command -v npm 2>/dev/null || true)"

if [ -f "$DIST_INDEX" ] && [ "$FORCE_FRONTEND" -eq 0 ]; then
  printf '[3/3] Detected prebuilt frontend/dist bundle — skipping npm install (pass --force-frontend to rebuild from source).\n'
elif [ -z "$NPM_CMD" ]; then
  printf '[错误] 当前缺少 frontend/dist 预编译产物且未检测到 Node.js/npm。请下载平台预构建包，或安装 Node.js 18+ 后重试。\n' >&2
  exit 1
else
  printf '[3/3] Installing frontend npm dependencies & building bundle...\n'
  (
    cd "$PROJECT_ROOT/frontend"
    if [ -n "$NPM_REGISTRY" ]; then
      npm install --cache "$npm_config_cache" --no-audit --no-fund --registry="$NPM_REGISTRY"
    else
      npm install --cache "$npm_config_cache" --no-audit --no-fund
    fi
    npm run build
  )
fi

printf '\nSetup completed! Next steps:\n'
printf '  1. Check .env (confirm real SIYUAN_DATA_DIR and optional SIYUAN_API_TOKEN)\n'
printf '  2. Sync prebuilt plugin (no Node.js needed): sh scripts/sync-plugin.sh --skip-build\n'
printf '  3. Launch Workbench: sh scripts/start-prod.sh\n'
