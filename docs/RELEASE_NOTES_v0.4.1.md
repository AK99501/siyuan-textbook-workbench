# Release v0.4.1 — 安全加固、跨平台打包与免 Node 安装体验修复

本次补丁版本针对 `v0.4.0` 代码审查中发现的跨平台压缩包兼容性、预构建插件同步流程及跨窗口通信边界进行了集中加固与完善。

## 修复与改进清单

- **跨平台 ZIP 条目规范化与防泄密审计加固**：
  - 修复 Windows `Compress-Archive` 生成反斜杠 `\` 路径导致 macOS / Linux 解压目录异常的问题，所有发行包条目统一规范化为 POSIX 正斜杠 `/`；
  - 强化打包阶段防泄密扫描规则，覆盖正反斜杠 `.env` / `.env.local` / `data/sessions` / `data/cache` 及反斜杠零容忍断言。
- **预构建包免 Node.js 插件同步闭环**：
  - `scripts/sync-plugin.ps1` 新增 `-SkipBuild` 参数（在未安装 Node.js 的机器上亦支持自动跳过编译直接部署预构建插件）；
  - `scripts/setup.ps1` 解除镜像源硬编码，改为可选 `-NpmRegistry` 参数。
- **安全与权限边界收紧**：
  - 插件离线诊断面板改为纯 DOM API（`createElement` + `textContent`）构建，消除 `innerHTML` 注入风险，并按操作系统自动展示 Windows / macOS / Linux 对应启动命令；
  - 跨窗口 `postMessage` 增加 `parentOrigin` 透传、严格 `event.origin` 比对、外部跳转 `http(s)` 协议白名单与思源块 ID 格式校验；
  - 后端 CORS 移除 `null` Origin 与 `allow_credentials`，`resolve_safe_pdf_path` 严格限制仅允许访问 `assets/` 与 `samples/` 目录。
- **功能一致性修复**：
  - `GET /api/v1/objects/{block_id}` 补齐跨教材反向依赖（`dependents`）聚合；
  - 插件异步探测长篇教材页数后完整对齐 `auto_open` 自动打开模式。

## 下载附件选择指南

- **`siyuan-textbook-workbench-v0.4.1-prebuilt.zip`（推荐绝大多数用户下载）**：内置编译好的前端静态产物、离线字体库与插件 `plugin/dist`，**无需安装 Node.js**，解压后依次运行 `scripts\setup.ps1` 与 `scripts\sync-plugin.ps1 -SkipBuild` 即可就绪。
- **`package.zip`**：独立思源标准插件安装包（v0.4.1），仅需单独更新思源插件时下载并覆盖解压至 `<思源工作空间>/data/plugins/siyuan-textbook-workbench/` 即可。
