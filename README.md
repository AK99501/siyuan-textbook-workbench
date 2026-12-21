# 非线性数学教材阅读工作台 (SiYuan Textbook Workbench)

面向数理教材构建的 **「PDF 原貌 + 对象锚点 + 多上下文工作台 + 思源双向笔记 + 回跳栈」** 四层解耦非线性阅读系统（绝不侵入或魔改思源内置 PDF.js DOM）。

> 为什么做这个项目、与思源 / MarginNote 等工具的差异、为什么选择“标签页内嵌独立 Web 工作台”的架构，详见 [docs/MOTIVATION.md](docs/MOTIVATION.md)。

## 环境要求

- Windows（启动脚本为 `.cmd` / PowerShell；后端本身为跨平台 Python）
- Python 3.10+、Node.js 18+
- 思源笔记桌面端（Phase 2 起需要）

## 配置与安全

1. 复制 `.env.example` 为 `.env`，填写 `SIYUAN_DATA_DIR`（思源工作空间 `data` 目录）。
2. 如思源设置了鉴权，从 **思源 → 设置 → 关于 → API token** 复制 Token 填入 `.env` 的 `SIYUAN_API_TOKEN`。
3. `.env` 已在 `.gitignore` 中，**不会被提交**；请勿将 Token、API Key 写入代码或 issue。
4. 示例教材 PDF（`data/samples/`）和本地缓存、阅读会话（`data/cache`、`data/sessions`）均不入库。请自行放入有合法使用权的 PDF（或放入思源 `assets/`）。
5. 思源插件的「后台静默启动脚本路径」默认为空，请在插件设置中填入本机 `scripts\start-backend.cmd` 的完整路径。

## 许可证

[MIT](LICENSE)


## 核心能力总览（Phase 1 ~ Phase 4 完整闭环）

- **Phase 1 · MVP 非线性阅读与光学切片**：
  - 原生 `PDF.js` 离线加载（含本地 `Adobe-GB1` CMap 与标准字体，完整支持 `XeLaTeX/xdvipdfmx` 中文数理教材）；
  - 拦截正文 `hyperref` 内部引用默认翻页：**主阅读区保持不动**，右侧工作台弹出 `300 DPI` 高清 PDF 光学切片卡片（支持切片内二级链式展开、`▲/▼` 边界微调、固定/折叠/排序、顶部回跳栈精准复位与金色脉冲高亮）。
- **Phase 2 · 思源笔记持久化底座（“机器铺底，人类转正”）**：
  - 自动解析仅存本地 `D:\Projects\siyuan-textbook-workbench\data\cache\`，零思源写入污染；
  - 主动转正/记笔记/挂依赖时按需写入思源原生块与 5 项标准属性（`custom-tb-type/label/pdf/anchor/deps`）及思源原生双链 `((id "标签"))`；
  - 内置离线 `KaTeX` 双向公式快记框，支持 `siyuan://blocks/<id>` 或思源内右侧分屏一键联动。
- **Phase 3 · 思源极薄启动器插件与单进程托管**：
  - 支持 `.pdf` 链接右键菜单「在教材工作台打开」、顶栏快捷选书菜单、长篇教材（`≥ 50` 页或指定笔记本）自动识别规则；
  - `addTab` 全尺寸内嵌页签、键盘快捷键隔离、外部系统浏览器全屏弹出、`/health` 探测与 `start-backend.cmd` 无黑框静默自启；
  - FastAPI 单进程（`127.0.0.1:8765`）同时托管 API 与前端构建产物。
- **Phase 4 · 无链接框选、跨书引用、会话恢复与图谱/AI 扩展**：
  - **手动框选建卡**：支持顶栏「框选建卡」或任意时刻按住 `Alt + 鼠标左键拖拽`，兼容无 `hyperref` 与纯图像扫描版 PDF；
  - **跨书依赖引用**：右侧卡片支持跨教材检索并关联其他书已转正的定义/定理，跨书切片同屏并置对照；
  - **阅读会话存取**：一键保存/恢复主视图页码、滚动坐标、缩放、回跳栈与右侧全部并置卡片；
  - **公式依赖图谱视图 & OCR/AI 扩展点**：内置拓扑分层 SVG 有向依赖图谱弹窗，并预留本地 `Pix2Tex` 公式 OCR 与本地 `Ollama` 数学推导助教扩展接口。

## 常用命令

1. **首次初始化环境与依赖**（所有缓存强制隔离在项目 `.cache/`）：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1
   ```
2. **日常生产单进程运行**（或直接在思源桌面端打开页签自动静默拉起）：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\start-prod.ps1
   ```
   访问地址：`http://127.0.0.1:8765`
3. **前后端热重载开发模式**：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1
   ```
4. **编译并同步思源插件**：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\sync-plugin.ps1
   ```
5. **一键构建开源发行包（自动剔除 `.env` 与本地缓存并执行防泄密校验）**：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\package-release.ps1
   ```
   产物输出于 `release/` 目录（含思源插件安装包 `package.zip`、预编译开箱即用包与纯净源码包）。
6. **运行各阶段自动化验收测试**：
   ```powershell
   .\backend\.venv\Scripts\python.exe .\backend\tests\verify_phase1.py
   .\backend\.venv\Scripts\python.exe .\backend\tests\verify_phase2.py
   .\backend\.venv\Scripts\python.exe .\backend\tests\verify_phase3.py
   .\backend\.venv\Scripts\python.exe .\backend\tests\verify_phase4.py
   ```
