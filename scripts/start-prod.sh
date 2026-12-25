#!/usr/bin/env sh
# [实验性 / 待实机验证] Linux & macOS 快速启动脚本（仅启动已就绪的 uvicorn，禁止在 12s 窗口内执行 venv/pip/npm）
set -u

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PROJECT_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"

# 补充 macOS GUI 启动时的常见 Homebrew / MacPorts / Unix 路径，避免从图形界面启动思源时找不到 Python 运行时
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin:$HOME/.local/bin:$HOME/.pyenv/shims"

export PIP_CACHE_DIR="$PROJECT_ROOT/.cache/pip"
export npm_config_cache="$PROJECT_ROOT/.cache/npm"
export PYTHONPYCACHEPREFIX="$PROJECT_ROOT/.cache/pycache"
export TMPDIR="$PROJECT_ROOT/.cache/tmp"

mkdir -p \
  "$PROJECT_ROOT/.cache" \
  "$PIP_CACHE_DIR" \
  "$npm_config_cache" \
  "$PYTHONPYCACHEPREFIX" \
  "$TMPDIR" \
  "$PROJECT_ROOT/data/cache" \
  "$PROJECT_ROOT/data/samples" \
  "$PROJECT_ROOT/data/sessions"

LOG_FILE="$PROJECT_ROOT/.cache/backend.log"
: > "$LOG_FILE"

log_info() {
  _ts="$(date '+%Y-%m-%d %H:%M:%S' 2>/dev/null || printf 'unknown-time')"
  printf '[%s] %s\n' "$_ts" "$1" >> "$LOG_FILE"
}

fail_fast() {
  _ts="$(date '+%Y-%m-%d %H:%M:%S' 2>/dev/null || printf 'unknown-time')"
  _msg="[$_ts] [启动失败] $1"
  printf '%s\n' "$_msg" >> "$LOG_FILE"
  printf '%s\n' "$_msg" >&2
  exit 1
}

read_env_value() {
  _key="$1"
  _file="$2"
  [ -f "$_file" ] || return 0
  awk -v k="$_key" '
    /^[[:space:]]*#/ || /^[[:space:]]*$/ { next }
    {
      sub(/\r$/, "", $0)
      idx = index($0, "=")
      if (idx > 0) {
        key = substr($0, 1, idx - 1)
        gsub(/^[[:space:]]+|[[:space:]]+$/, "", key)
        if (key == k) {
          val = substr($0, idx + 1)
          gsub(/^[[:space:]]+|[[:space:]]+$/, "", val)
          if ((substr(val, 1, 1) == "\"" && substr(val, length(val), 1) == "\"") ||
              (substr(val, 1, 1) == "\047" && substr(val, length(val), 1) == "\047")) {
            val = substr(val, 2, length(val) - 2)
          }
          out = val
        }
      }
    }
    END { if (out != "") printf "%s", out }
  ' "$_file"
}

# 1. 校验 .env 存在
ENV_FILE="$PROJECT_ROOT/.env"
if [ ! -f "$ENV_FILE" ]; then
  fail_fast "未找到配置文件 $ENV_FILE。请先在项目目录执行 sh scripts/setup.sh 完成初始化，并填写真实的 SIYUAN_DATA_DIR。"
fi

# 2. 校验 SIYUAN_DATA_DIR 配置合法且目录存在
SIYUAN_DATA_DIR_VAL="$(read_env_value "SIYUAN_DATA_DIR" "$ENV_FILE")"
case "$SIYUAN_DATA_DIR_VAL" in
  "~") SIYUAN_DATA_DIR_VAL="$HOME" ;;
  "~/"*) SIYUAN_DATA_DIR_VAL="$HOME/${SIYUAN_DATA_DIR_VAL#??}" ;;
esac

if [ -z "$SIYUAN_DATA_DIR_VAL" ]; then
  fail_fast ".env 中未配置 SIYUAN_DATA_DIR。请在 $ENV_FILE 中填写本机思源工作空间的 data 目录路径。"
fi

case "$SIYUAN_DATA_DIR_VAL" in
  *'<your-name>'*|[A-Za-z]:\\*|[A-Za-z]:/*)
    fail_fast ".env 中的 SIYUAN_DATA_DIR 仍为占位符或 Windows 路径 ($SIYUAN_DATA_DIR_VAL)。请修改为本机真实的思源 data 目录路径。"
    ;;
esac

if [ ! -d "$SIYUAN_DATA_DIR_VAL" ]; then
  fail_fast ".env 中的 SIYUAN_DATA_DIR 目录不存在: $SIYUAN_DATA_DIR_VAL。请在思源「设置 -> 关于 -> 工作空间路径」核对路径后更新 .env。"
fi

# 3. 校验虚拟环境已就绪（绝不在此自动建 venv 或 pip install）
VENV_PY="$PROJECT_ROOT/backend/.venv/bin/python"
if [ ! -x "$VENV_PY" ]; then
  fail_fast "未找到已就绪的 Python 虚拟环境 ($VENV_PY)。请先在终端运行 sh scripts/setup.sh 完成依赖安装，再启动服务。"
fi

# 4. 校验前端预构建产物已存在（绝不在此自动执行 npm run build）
DIST_INDEX="$PROJECT_ROOT/frontend/dist/index.html"
if [ ! -f "$DIST_INDEX" ]; then
  fail_fast "未找到前端静态产物 ($DIST_INDEX)。请使用平台预构建发行包，或在安装 Node.js 18+ 后运行 sh scripts/setup.sh --force-frontend。"
fi

BACKEND_HOST_VAL="$(read_env_value "BACKEND_HOST" "$ENV_FILE")"
BACKEND_PORT_VAL="$(read_env_value "BACKEND_PORT" "$ENV_FILE")"
HOST="${BACKEND_HOST_VAL:-127.0.0.1}"
PORT="${BACKEND_PORT_VAL:-8765}"

log_info "Starting single-process Workbench on http://${HOST}:${PORT} (SIYUAN_DATA_DIR=${SIYUAN_DATA_DIR_VAL})"
printf 'Starting single-process Workbench on http://%s:%s (logs: %s)\n' "$HOST" "$PORT" "$LOG_FILE"

cd "$PROJECT_ROOT/backend" || fail_fast "无法进入后端目录: $PROJECT_ROOT/backend"
exec "$VENV_PY" -m uvicorn app.main:app --host "$HOST" --port "$PORT" >> "$LOG_FILE" 2>&1
