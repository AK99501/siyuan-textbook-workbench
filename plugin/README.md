# 非线性数学教材阅读工作台（思源极薄启动器插件）

> **实测范围与安全边界声明**：
> - **平台支持**：目前仅在 **Windows** 完成实机验证；**Linux 与 macOS 属实验性（待实机验证）状态**，建议先在测试笔记本试用。Linux 沙箱版思源（Flatpak / Snap / 受限 AppImage）可能限制子进程自动拉起与 `siyuan://` 回跳，建议在宿主机终端手动运行 `sh scripts/start-prod.sh`。
> - **数据只读与一键回滚**：原教材 PDF 全程只读、自动解析缓存隔离在项目目录 `data/` 与 `.cache/` 中、思源内仅在主动转正或保存笔记时写入独立结构索引文档。因后台 `uvicorn` 以分离进程方式启动，关闭思源后 `127.0.0.1:8765` 通常仍会驻留后台；如遇异常，停用本插件并结束占用 `127.0.0.1:8765` 端口的后台进程即可完全恢复。

面向高等数学、线性代数、微分方程、理论物理等**数理教材精读场景**，在思源笔记标签页内提供 **「PDF 原貌 + 对象锚点 + 300 DPI 光学切片 + 多上下文工作台 + 思源双向笔记 + 回跳栈」** 的非线性阅读体验。

## 为什么需要配套本地后端？

浏览器端纯 JS 难以精准提取 LaTeX `hyperref` 语义包围盒与零失真公式切片，且直接魔改思源内置 PDF.js DOM 极易随版本升级崩溃。因此本插件采用**极薄容器 + 本地 `FastAPI + PyMuPDF` 单进程服务（`127.0.0.1:8765`）**的四层解耦架构：

1. **绝不侵入思源内置 PDF.js DOM**，升级思源零兼容负担；
2. **“机器铺底，人类转正”**：自动解析的目录与 `hyperref` 链接仅缓存在本地磁盘，绝不污染思源笔记本；仅当你主动点击「转正思源 / 写笔记 / 挂依赖」时，才写入思源原生块与 `custom-tb-*` 属性。

## 安装与联动配置（3 步就绪，无需 Node.js）

1. 前往 [GitHub Releases](https://github.com/AK99501/siyuan-textbook-workbench/releases) 按系统下载对应预构建包并初始化环境：
   - **Windows（已实测）**：下载 `siyuan-textbook-workbench-v0.5.0-windows-prebuilt.zip` 解压后运行：
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1
     ```
   - **Linux / macOS（实验性）**：下载 `...-linux-prebuilt.tar.gz` 或 `...-macos-prebuilt.tar.gz`，解压后运行：
     ```sh
     sh scripts/setup.sh
     ```
2. 编辑项目根目录 `.env`，核对 `SIYUAN_DATA_DIR`（思源工作空间 `data` 目录）与 `SIYUAN_API_TOKEN`；在思源中启用本插件后，打开插件设置将 **「后台静默启动脚本路径」** 填写为：
   - Windows：`<解压目录>\scripts\start-backend.cmd`
   - macOS / Linux（实验性）：`<解压目录>/scripts/start-prod.sh`
3. 在思源文档中**右键任意 `.pdf` 链接 → 「在教材工作台打开」**（或点击思源右上角顶栏的「教材工作台」图标）：插件会自动探测并后台拉起本地 `8765` 服务，在思源页签内无缝呈现三栏阅读工作台！

## 核心快捷操作

- **点击蓝色虚线引用热区**：中间主视图**保持原地不翻页**，右侧弹出目标公式/定义的 `300 DPI` 光学切片卡片（切片内仍可继续点击二级引用链式展开）。
- **`Alt` + 鼠标左键拖拽**（或点顶栏「框选建卡」）：针对无 `hyperref` 或扫描版 PDF 任意截取区域生成切片卡片。
- **`Ctrl + Enter` / `Ctrl + S`**：在卡片笔记框内一键完成对象转正并同步 Markdown / `$KaTeX$` 公式笔记至思源。
- **按住 `Shift` 点击 PDF 链接**：临时跳过自动识别规则，使用思源默认方式打开 PDF。
