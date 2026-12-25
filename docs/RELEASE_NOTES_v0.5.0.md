# Release v0.5.0 — 跨平台分包拆分、Unix 启停分离与思源批量 SQL 性能优化

本次版本在保持**单一代码库与共享前端/插件构建产物**的前提下，将发行压缩包按操作系统精准拆分，系统性修复 Linux / macOS 跨平台脚本与扫描问题，并彻底消除了思源对象查询中的 N+1 HTTP 请求风暴与静默截断隐患。

> **实测范围提示**：本版本在 **Windows** 已完成完整实机闭环验证；**Linux 与 macOS 预构建发行包目前属于实验性（待实机验证）状态**，欢迎先在测试笔记本试用并反馈问题。

---

## 核心变更清单

### 1. 按系统拆分发行压缩包与打包审计加固 (`scripts/package-release.ps1`)
- 将单一 `prebuilt.zip` 拆分为 5 份独立产物（共用同一次 `frontend/dist` 与 `plugin/dist` 构建，无重复业务代码）：
  - **`siyuan-textbook-workbench-v0.5.0-windows-prebuilt.zip`**（平铺根目录，仅含 Windows 脚本与 Windows `.env.example`）
  - **`siyuan-textbook-workbench-v0.5.0-linux-prebuilt.tar.gz`**（外层包裹 `siyuan-textbook-workbench-v0.5.0-linux/` 目录，实验性・待实机验证）
  - **`siyuan-textbook-workbench-v0.5.0-macos-prebuilt.tar.gz`**（外层包裹 `siyuan-textbook-workbench-v0.5.0-macos/` 目录，实验性・待实机验证）
  - **`package.zip`**（通用思源插件包，平铺根目录，跨平台共用）
  - **`siyuan-textbook-workbench-v0.5.0-source.zip`**（纯净 Git 源码归档）
- Linux / macOS `.tar.gz` 通过内置 Python `tarfile` 打包，强制保留 `scripts/*.sh` 的 **`0755` 可执行权限位**与 **纯 `LF` 换行**，并生成无 `C:\Users\...` 残留的平台专属 `.env.example`。
- 修复打包审计正则 `$ForbiddenEntryPattern` 的末尾边界为 `(^|[\\/])data[\\/](sessions|cache)([\\/]|$)`，避免误拦截 `data/cache.txt` 这类文件，同时继续严格拦截 `data/cache/*`、`data\sessions\*`、`.env`、`*.pdf`、`*.log` 与反斜杠条目。

### 2. Linux / macOS 跨平台适配修复
- **彻底拆分“装环境”与“启服务”**：
  - 新增 `scripts/setup.sh`（负责探测 Python `3.10+`、创建 `backend/.venv`、安装依赖、生成平台 `.env`，预构建包默认免 Node.js）；
  - 新增 `scripts/sync-plugin.sh`（支持 `--skip-build`，免 Node.js 直接同步 `plugin/dist`）；
  - 精简 `scripts/start-prod.sh`：严禁在插件 12 秒等待窗口内悄悄执行 `venv`/`pip`/`npm`，缺失 `.env`、无效 `SIYUAN_DATA_DIR` 或缺少虚拟环境时秒级将明确中文错误写入 `.cache/backend.log` 并以非零退出码返回。
- **macOS GUI 启动 `PATH` 兼容**：`setup.sh` 与 `start-prod.sh` 主动探测 `/opt/homebrew/bin`、`/usr/local/bin` 等常见路径，避免从 Finder / Dock 图形界面启动思源时找不到 Homebrew Python。
- **修复 Linux 大小写敏感漏扫 `.PDF`**：`backend/app/services/pdf_engine.py` 改为大小写不敏感后缀过滤（`p.suffix.lower() == ".pdf"`）。
- **消除插件文案 Windows 偏置**：`plugin/src/healthProbe.ts` 与 `plugin/src/index.ts` 按当前操作系统动态显示对应启动脚本路径与 `.cache/backend.log` 路径；`plugin/plugin.json` 保留 `backends: ["windows", "linux", "darwin"]` 并在文档与设置提示中标注 Unix 为实验性支持。
- **跨平台验收脚本与轻量冒烟 CI**：`backend/tests/verify_phase3.py` 按 `sys.platform` 分支验证 `start-backend.cmd`（Win）与 `start-prod.sh`（Unix），新增 `backend/tests/verify_v050_units.py` 与只读权限的 `.github/workflows/ci-smoke.yml`。

### 3. 性能边界与细节修复
- **动态显示插件实际体积**：`scripts/sync-plugin.ps1` 与 `scripts/sync-plugin.sh` 动态统计并输出 `index.js` 与 `plugin/dist` 实际 KB 数（替代硬编码 `~25KB`）。
- **消除思源对象查询 N+1 与硬编码静默截断**（`backend/app/services/siyuan_client.py`）：
  - 以单次聚合 SQL `JOIN` 替代逐块 `getBlockAttrs + getBlockKramdown` N+1 HTTP 请求，并辅以短期写穿透缓存与索引文档增量对齐保障 `0ms` 写后即读一致性；
  - `get_object_detail` 与 `build_dependency_graph` 改为定向 `custom-tb-deps` SQL 反查，彻底移除全库扫描；
  - 跨书检索将关键词下推至 SQL `LIKE`（完整转义 `\`、`%`、`_`、`'`）后再执行分页，防止先截断再过滤导致漏搜；
  - 默认安全上限提升至同书 `2000`（`1600` 预警）、跨书搜索 `500`、详情反链 `100`，触及上限时通过响应字段（`truncated`、`warning`）在前端列表、跨书下拉框与依赖图谱中给出明确提示。

---

## 下载附件选择指南

| 发行附件 | 适用对象 | 目录结构 & 使用方式 |
| :--- | :--- | :--- |
| **`siyuan-textbook-workbench-v0.5.0-windows-prebuilt.zip`** | **Windows 用户（已实测・推荐）** | 平铺根目录，免 Node.js；解压后依次运行 `scripts\setup.ps1` 与 `scripts\sync-plugin.ps1 -SkipBuild`。 |
| **`siyuan-textbook-workbench-v0.5.0-linux-prebuilt.tar.gz`** | Linux 用户（实验性・待实机验证） | 外层包裹 `siyuan-textbook-workbench-v0.5.0-linux/`，`.sh` 已含 `0755` 权限；`tar -xzf` 解压后运行 `sh scripts/setup.sh` 与 `sh scripts/sync-plugin.sh --skip-build`。 |
| **`siyuan-textbook-workbench-v0.5.0-macos-prebuilt.tar.gz`** | macOS 用户（实验性・待实机验证） | 外层包裹 `siyuan-textbook-workbench-v0.5.0-macos/`，`.sh` 已含 `0755` 权限；`tar -xzf` 解压后运行 `sh scripts/setup.sh` 与 `sh scripts/sync-plugin.sh --skip-build`。 |
| **`package.zip`** | 仅更新思源插件（跨平台通用） | 平铺根目录；覆盖解压至 `<思源 data 目录>/plugins/siyuan-textbook-workbench/`。 |
| **`siyuan-textbook-workbench-v0.5.0-source.zip`** | 开发者（纯净源码） | 包含全部平台脚本与源码，需自行准备 Python `3.10+` 与 Node.js `18+`。 |
