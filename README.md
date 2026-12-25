# 非线性数学教材阅读工作台 · SiYuan Textbook Workbench

<p align="center">
  <img src="https://img.shields.io/badge/Version-v0.5.0-2563eb?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/SiYuan-%E2%89%A53.1.0-059669?style=flat-square" alt="SiYuan >= 3.1.0" />
  <img src="https://img.shields.io/badge/Python-3.10%2B-3776ab?style=flat-square" alt="Python 3.10+" />
  <img src="https://img.shields.io/badge/Offline-PDF.js%20%2B%20KaTeX-7c3aed?style=flat-square" alt="100% Offline" />
  <img src="https://img.shields.io/badge/License-MIT-f59e0b?style=flat-square" alt="MIT License" />
</p>

> **平台实测范围与数据安全边界声明**：
> - **实测状态**：当前仅在 **Windows 10/11** 完成完整实机闭环验证；**Linux 与 macOS 发行包目前属于实验性（Experimental / 待实机验证）状态**，建议首次先在测试笔记本试用。另请注意：Linux 沙箱版思源（Flatpak / Snap / 受限 AppImage）可能限制子进程自动拉起脚本及 `siyuan://` 协议回跳，建议在宿主机终端手动运行 `sh scripts/start-prod.sh`。
> - **数据安全与回滚方式**：原教材 PDF 全程 `100%` 只读；自动解析缓存与阅读会话严格隔离在项目目录 `data/` 与 `.cache/` 下；思源笔记内仅在你主动点击「转正思源 / 保存笔记 / 关联依赖」时写入独立 `/教材工作台/{书名} - 结构索引` 文档。因后台 `uvicorn` 采用分离进程（detached）拉起，关闭思源后 `127.0.0.1:8765` 通常仍会驻留后台；如遇任何异常，在思源中停用本插件并结束占用 `127.0.0.1:8765` 的后台 Python/`uvicorn` 进程即可彻底恢复原状。

> **把阅读器从“线性翻页器”升级为以数理逻辑依赖为骨架的非线性阅读系统**——读者不是在物理页码间来回翻找，而是在**公式、定义、定理、目录与思源笔记**构成的知识网络中并置推演，同时始终保持原文阅读现场不丢失。

![非线性数学教材阅读工作台界面架构示意](docs/preview.png)

---

## 一、 为什么要做这个项目？

传统 PDF 阅读器默认从头往后线性翻页，但精读高等数学、线性代数、偏微分方程、理论物理等**数理教材**时的真实思考流是高度非线性的：

> **核心阅读闭环**：停留在第 84 页看推导 → 点击正文引用 `(3.4)`（**主阅读区保持原地不动！**） → 右侧工作台弹出第 42 页公式 `(3.4)` 的 **300 DPI 零失真光学切片** → 在切片内直接点击其引用的 `定义 2.1` 继续并置展开第 15 页定义卡片 → 同屏编写/查看挂载于该公式上的**思源双向 KaTeX 笔记** → 通过**顶部回跳栈**一键回到第 84 页原推导位置并脉冲高亮。

| 维度 | 传统 PDF 阅读器 | 思源原生 PDF / Notion | MarginNote / 独立摘录软件 | **本工作台 (SiYuan Workbench)** |
| :--- | :--- | :--- | :--- | :--- |
| **点击内部公式引用 `(3.4)`** | 整页跳走，打断当前推导心流 | 缺乏多级逻辑链并置 | 需手动摘录，不支持原生 `hyperref` 直出切片 | **拦截默认跳页**，主视图不动，右侧直出 `300 DPI` 光学切片（支持切片内链式点击） |
| **复杂公式/交换图保真度** | 原貌显示，但无对象级组织 | 转 Markdown 极易错位崩坏 | 截图卡片但脱离思源生态 | **300 DPI 局部光学切片**保留印刷质感 + 下方挂载原生 `KaTeX` 笔记 |
| **知识沉淀与数据归属** | 孤立页码批注 | 块级双链强，但 PDF 仅作为附件 | 数据易困在独立私有库 | **“机器铺底，人类转正”**：自动解析零污染，按需转正为思源原生块与双链 |
| **跨教材前置定理引用** | 需多开窗口来回翻找 | 仅文档级引用 | 跨书公式依赖管理弱 | 右侧卡片直接**跨教材检索并关联前置定义**，多书切片同屏并置 |

> 完整设计动机与工程架构取舍（Q1–Q4），详见 **[docs/MOTIVATION.md](docs/MOTIVATION.md)**。

---

## 二、 四层解耦架构（零思源内置 PDF.js DOM 侵入）

为彻底避开“纯前端 JS 难以精准推断数学公式语义包围盒”与“魔改思源内部 PDF DOM 随宿主升级即崩”两大硬坑，系统采用**四层完全解耦架构**：

```mermaid
flowchart LR
    subgraph L1["第 1 层：思源极薄启动器插件"]
        Menu["右键 .pdf 菜单 / 顶栏选书 / 长篇教材自动识别"]
        Tab["addTab 全尺寸 iframe 页签 (快捷键隔离 + 静默拉起)"]
    end

    subgraph L3["第 3 层：独立 Web 阅读工作台 (React + PDF.js + KaTeX)"]
        Stack["顶部逻辑回跳栈 + 阅读会话快照"]
        Main["主阅读区 (原生 PDF.js + Adobe-GB1 离线字体 + 热区/框选层)"]
        WB["右侧多上下文工作台 (300DPI 切片 + 依赖芯片 + 双向快记)"]
    end

    subgraph L2["第 2 层：本地 Python 单进程服务 (:8765)"]
        Fitz["PyMuPDF 解析引擎 (目录 + hyperref 语义框推断 + 高清切片)"]
        Proxy["思源 API 代理 + 会话存储 + 本地 OCR/AI 扩展点"]
    end

    subgraph L4["第 4 层：思源笔记持久化底座 (:6806)"]
        IndexDoc["教材结构索引文档 (按需转正原生块 + custom-tb-* + 双链)"]
    end

    Menu --> Tab -->|"单进程托管 / postMessage 分屏联动"| L3
    Main -->|"拦截翻页 / Alt+拖拽框选"| WB
    WB <--> Stack
    L3 <-->|"REST / HTTP Range"| L2
    Proxy <-->|"仅在人类转正时读写"| IndexDoc
```

---

## 三、 核心功能特性

1. **原生 `hyperref` 拦截与 300 DPI 光学切片**：
   - 自动兼容 PyMuPDF `LINK_NAMED` 与 `LINK_GOTO` 双坐标系，行间留白自动吸附（防半截切字）、插图题注自动向上包揽图体；
   - 每张右侧卡片支持 `▲/▼` 切片上下边界实时微调、图钉固定、折叠排序、双击灯箱放大，以及**直接在切片图像内点击二级引用继续展开上游定义**。
2. **完整离线 `XeLaTeX / Adobe-GB1` 中文数理字体支持**：
   - 本地离线托管 `pdf.worker`、`169` 个 `.bcmap` CMap 字库与 `16` 个标准字体以及 `KaTeX` 离线数学字体，**零外部 CDN 请求**，完美渲染无 `/ToUnicode` 表的 `FandolSong / FandolHei` 等 LaTeX 编译教材。
3. **“机器铺底，人类转正”思源双向底座**：
   - 自动解析的目录与数百条内部链接仅缓存在本地 `data/cache/`，**对思源笔记本零写入污染**；
   - 仅当点击「转正思源」、保存笔记或关联前置依赖时，才在选定笔记本下按需创建 `/教材工作台/{书名} - 结构索引` 原生块，同步写入思源原生块引用 `((dep_id "定义 2.1"))` 激活思源反链与关系图；
   - 点击卡片右上角 **「↗ 在思源打开」**：在思源内嵌模式下直接在**右侧分屏**定位到对应笔记块，外部浏览器模式下通过 `siyuan://blocks/<id>` 唤起思源。
4. **无 `hyperref` / 扫描版 PDF 手动框选建卡**：
   - 点击顶栏「框选建卡」或任意时刻 **按住 `Alt` + 鼠标左键拖拽**，即可截取任意公式/定理生成 `300 DPI` 切片卡片（文字版自动识别标题与类型，纯图片扫描版自动优雅降级）。
5. **跨教材依赖引用、阅读会话恢复与拓扑依赖图谱**：
   - 支持跨书检索并关联其他教材已转正的定义/定理，跨书切片同屏并置对照；
   - 一键保存与恢复完整推导现场（主视图教材、页码、像素级滚动位置、缩放倍率、回跳栈与右侧全部卡片）；
   - 内置交互式 SVG **公式/定理拓扑依赖图谱（DAG）**，并预留本地 `Pix2Tex` 公式 OCR 与本地 `Ollama`（如 `qwen2.5-math`）推导助教扩展接口。

---

## 四、 快速开始

### 方式 A：普通用户（按系统下载预构建发行包，无需安装 Node.js！）

#### Windows（已实机验证 · 推荐）

1. **环境准备**：已安装 **思源笔记桌面端**（`≥ 3.1.0`）与 **Python `3.10+`**。
2. **下载与一键初始化**：
   - 前往 [GitHub Releases](https://github.com/AK99501/siyuan-textbook-workbench/releases) 下载 `siyuan-textbook-workbench-v0.5.0-windows-prebuilt.zip` 并解压到本地目录（建议路径不含特殊符号）；
   - 在解压目录打开 PowerShell 执行初始化（会自动创建虚拟环境、安装轻量 Python 依赖并生成默认 `.env`）：
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1
     ```
3. **检查 `.env` 配置**：
   - 打开根目录生成的 `.env`，确认 `SIYUAN_DATA_DIR` 指向你的思源工作空间 `data` 目录；
   - 如思源开启了 API 鉴权，从 **思源 → 设置 → 关于 → API token** 复制填入 `SIYUAN_API_TOKEN=`。
4. **安装并启用思源插件**：
   - 预构建包已内置编译好的插件产物（无需 Node.js），直接执行：
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\scripts\sync-plugin.ps1 -SkipBuild
     ```
     （或将 Releases 中的通用 `package.zip` 解压至 `<思源 data 目录>\plugins\siyuan-textbook-workbench\`）；
   - 在思源桌面端打开 **设置 → 集市 → 已下载 → 插件**，启用 **「非线性数学教材阅读工作台」**；
   - 打开该插件设置，将 **「后台静默启动脚本路径」** 填入本机 `<解压目录>\scripts\start-backend.cmd`。
5. **开始阅读**：
   - 在思源笔记中**右键任意 `.pdf` 链接 → 「在教材工作台打开」**（或点击思源右上角顶栏书本图标）——插件将自动无黑框拉起本地 `127.0.0.1:8765` 服务并在思源标签页内打开工作台！
   - 也可单独运行 `powershell -ExecutionPolicy Bypass -File .\scripts\start-prod.ps1` 在任意浏览器访问 `http://127.0.0.1:8765`。

#### Linux / macOS（实验性 · 待实机验证，建议先在测试笔记本试用）

1. 前往 [GitHub Releases](https://github.com/AK99501/siyuan-textbook-workbench/releases) 按系统下载：
   - Linux：`siyuan-textbook-workbench-v0.5.0-linux-prebuilt.tar.gz`
   - macOS：`siyuan-textbook-workbench-v0.5.0-macos-prebuilt.tar.gz`
2. 解压（归档外层已包裹独立目录，不会散落当前文件夹）并初始化环境（免 Node.js）：
   ```sh
   tar -xzf siyuan-textbook-workbench-v0.5.0-linux-prebuilt.tar.gz
   cd siyuan-textbook-workbench-v0.5.0-linux

   # 1. 创建 backend/.venv、安装 Python 依赖并生成 .env
   sh scripts/setup.sh
   # 请编辑 .env，将 SIYUAN_DATA_DIR 改为思源「设置 -> 关于 -> 工作空间路径」下的真实 data 目录并填入 API Token

   # 2. 免 Node.js 直接同步思源插件
   sh scripts/sync-plugin.sh --skip-build

   # 3. 手动启动或将该脚本完整路径填入思源插件设置（start-prod.sh 仅负责秒级启动已就绪的 uvicorn）
   sh scripts/start-prod.sh
   ```
   > 排查提示：若插件自动拉起超时，请查看项目目录下的 `.cache/backend.log` 获取明确中文诊断信息。

### 方式 B：开发者（从源码克隆构建）

需要 **Python `3.10+`** 与 **Node.js `18+`**：

```powershell
git clone https://github.com/AK99501/siyuan-textbook-workbench.git
cd siyuan-textbook-workbench

# 1. 初始化 Python 虚拟环境并编译前端 bundle（缓存全部隔离在项目 .cache/ 目录）
powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1 -ForceFrontend

# 2. 编译并部署思源插件至本地思源 data/plugins/
powershell -ExecutionPolicy Bypass -File .\scripts\sync-plugin.ps1

# 3. 启动前后端热重载开发模式 (Backend :8765 + Vite :5173)
powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1
```

---

## 五、 交互与快捷键速查

| 操作 / 快捷键 | 触发位置 | 效果说明 |
| :--- | :--- | :--- |
| **左键点击蓝色虚线框** | 主阅读区 / 右侧切片内 | **拦截默认跳页**，在右侧工作台弹出（或链式展开）目标 `300 DPI` 光学切片 |
| **`Alt` + 鼠标左键拖拽** | 主阅读区任意 PDF 页 | 即时手动框选建卡（无 `hyperref` / 扫描版教材利器） |
| **`Ctrl + Enter` / `Ctrl + S`** | 右侧卡片笔记编辑框 | 一键完成对象转正并将 Markdown / `$KaTeX$` 笔记同步至思源块 |
| **`Shift` + 左键点击 `.pdf`** | 思源文档正文链接 | 临时跳过插件长篇教材自动识别规则，以思源默认方式打开 PDF |
| **双击卡片标题 / 切片图像** | 右侧工作台卡片 | 双击标题重命名（同步 `custom-tb-label`）；双击切片打开高清放大灯箱 |

---

## 六、 思源块持久化属性规范（`custom-tb-*`）

所有“人类转正”的对象均作为标准思源原生引述容器块（`type='b'`）存储在你的思源笔记本中，零私有数据库锁定：

| 自定义属性键 | 示例值 | 含义说明 |
| :--- | :--- | :--- |
| `custom-tb-type` | `formula` / `definition` / `theorem` / `figure` / `excerpt` | 教材知识对象语义分类 |
| `custom-tb-label` | `公式 (3.4)` / `定义 2.1 (内积空间)` | 对象编号或可读标题 |
| `custom-tb-pdf` | `assets/linear-algebra.pdf` | 关联的教材 PDF 相对路径 |
| `custom-tb-anchor` | `p42:0.0824,0.2846,0.9100,0.4101` | `1-based` 页码 + 左上角原点归一化切片包围盒 |
| `custom-tb-deps` | `20261220214605-tq6q2a8,...` | 逗号分隔的前置依赖思源块 ID 列表（同时在块内生成原生双链） |

---

## 七、 可选扩展：接入本地公式 OCR 与本地数学大模型

项目默认内置零外部依赖的矢量提取与推导核验模板生成器；如需增强扫描版公式识别或本地 AI 推导，可在 `.env` 中取消注释并配置：

```dotenv
# 接入本地 Pix2Tex / RapidLaTeXOCR HTTP 服务
EXT_OCR_PROVIDER=pix2tex_http
EXT_OCR_ENDPOINT=http://127.0.0.1:8502/predict

# 接入本地 Ollama 或任意 OpenAI 兼容数学模型服务
EXT_LLM_PROVIDER=openai_compatible
EXT_LLM_BASE_URL=http://127.0.0.1:11434/v1
EXT_LLM_MODEL=qwen2.5-math:7b
```

---

## 八、 目录结构与安全说明

```text
siyuan-textbook-workbench/
├── backend/          # FastAPI + PyMuPDF 解析引擎、思源 API 代理、会话与 OCR/AI 扩展点
├── frontend/         # React + TypeScript + 原生 PDF.js (含离线 CMap) + 离线 KaTeX 三栏工作台
├── plugin/           # 思源极薄启动器与 addTab 内嵌标签页容器插件
├── scripts/          # 环境初始化、单进程启动、插件同步与带防泄密审计的一键发行打包脚本
└── docs/             # 设计初衷架构问答 (MOTIVATION.md) 与预览图
```

- **隐私与版权保护**：`.env`（含 `SIYUAN_API_TOKEN`）、`data/samples/*.pdf` 本地教材、阅读会话与 `.cache/` 均已在 `.gitignore` 中严格排除，且 `scripts/package-release.ps1` 内置压缩包防泄密扫描拦截。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
