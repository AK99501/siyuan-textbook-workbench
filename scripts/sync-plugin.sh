#!/usr/bin/env sh
# [实验性 / 待实机验证] Linux & macOS 思源插件同步脚本（支持 --skip-build 免 Node.js 直接同步 plugin/dist）
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PROJECT_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"

SKIP_BUILD=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    -h|--help)
      cat <<'EOF'
用法: sh scripts/sync-plugin.sh [--skip-build]

选项:
  --skip-build    跳过 tsc/esbuild 编译，直接同步预构建的 plugin/dist 到思源插件目录（无需 Node.js）
EOF
      exit 0
      ;;
    *)
      printf '[错误] 未知参数: %s（使用 --help 查看用法）\n' "$1" >&2
      exit 1
      ;;
  esac
done

export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin:$HOME/.local/bin"
export npm_config_cache="$PROJECT_ROOT/.cache/npm"
export TMPDIR="$PROJECT_ROOT/.cache/tmp"
mkdir -p "$npm_config_cache" "$TMPDIR"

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

ENV_FILE="$PROJECT_ROOT/.env"
SIYUAN_DATA_DIR_CFG="$(read_env_value "SIYUAN_DATA_DIR" "$ENV_FILE")"
if [ -n "$SIYUAN_DATA_DIR_CFG" ]; then
  SIYUAN_DATA_DIR="$SIYUAN_DATA_DIR_CFG"
elif [ -z "${SIYUAN_DATA_DIR:-}" ]; then
  SIYUAN_DATA_DIR="$HOME/SiYuan/data"
fi

case "$SIYUAN_DATA_DIR" in
  "~") SIYUAN_DATA_DIR="$HOME" ;;
  "~/"*) SIYUAN_DATA_DIR="$HOME/${SIYUAN_DATA_DIR#??}" ;;
esac

case "$SIYUAN_DATA_DIR" in
  *'<your-name>'*|[A-Za-z]:\\*|[A-Za-z]:/*)
    printf '[错误] .env 中的 SIYUAN_DATA_DIR 仍为占位符或 Windows 路径 (%s)，请先修改为本机真实的思源 data 目录。\n' "$SIYUAN_DATA_DIR" >&2
    exit 1
    ;;
esac

if [ ! -d "$SIYUAN_DATA_DIR" ]; then
  printf '[错误] 未找到思源 data 目录: %s。请先检查 .env 中的 SIYUAN_DATA_DIR 配置。\n' "$SIYUAN_DATA_DIR" >&2
  exit 1
fi

DIST_DIR="$PROJECT_ROOT/plugin/dist"
DIST_INDEX_JS="$DIST_DIR/index.js"
NPM_CMD="$(command -v npm 2>/dev/null || true)"

if [ "$SKIP_BUILD" -eq 1 ] || { [ -f "$DIST_INDEX_JS" ] && [ -z "$NPM_CMD" ]; }; then
  if [ ! -f "$DIST_INDEX_JS" ]; then
    printf '[错误] 未找到预编译插件产物 %s。请使用平台预构建发行包，或在安装 Node.js 18+ 后去掉 --skip-build 执行编译。\n' "$DIST_INDEX_JS" >&2
    exit 1
  fi
  printf '[1/2] Skipping plugin build (using existing prebuilt plugin/dist bundle)...\n'
elif [ -z "$NPM_CMD" ]; then
  printf '[错误] 未找到预编译插件产物 %s 且本机未检测到 Node.js/npm。请下载平台预构建发行包 / package.zip，或安装 Node.js 18+ 后重试。\n' "$DIST_INDEX_JS" >&2
  exit 1
else
  printf '[1/2] Building SiYuan Launcher Plugin (tsc + esbuild)...\n'
  (
    cd "$PROJECT_ROOT/plugin"
    npm run build
  )
fi

INDEX_BYTES="$(wc -c < "$DIST_INDEX_JS" | tr -d ' ')"
TOTAL_BYTES="$(find "$DIST_DIR" -type f -exec cat {} + | wc -c | tr -d ' ')"
INDEX_KB="$(awk -v b="$INDEX_BYTES" 'BEGIN { v = b / 1024; if (v < 0.1) v = 0.1; printf "%.1f", v }')"
TOTAL_KB="$(awk -v b="$TOTAL_BYTES" 'BEGIN { v = b / 1024; if (v < 0.1) v = 0.1; printf "%.1f", v }')"

TARGET_PLUGIN_DIR="$SIYUAN_DATA_DIR/plugins/siyuan-textbook-workbench"
printf '[2/2] Syncing compiled plugin bundle (index.js %sKB, total %sKB) to %s ...\n' "$INDEX_KB" "$TOTAL_KB" "$TARGET_PLUGIN_DIR"
mkdir -p "$TARGET_PLUGIN_DIR"
cp -R "$DIST_DIR"/. "$TARGET_PLUGIN_DIR"/

printf 'Plugin synced successfully to: %s\n' "$TARGET_PLUGIN_DIR"
printf 'Tip: In SiYuan Desktop, go to「设置 -> 集市 -> 已下载 -> 插件」to enable '\''非线性数学教材阅读工作台'\'' (first time), or reload UI after updates.\n'
