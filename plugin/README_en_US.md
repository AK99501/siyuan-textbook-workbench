# Nonlinear Math Textbook Reading Workbench (SiYuan Launcher Plugin)

> **Platform Status & Data Safety Notice**:
> - **Tested Scope**: Fully verified on **Windows** only. **Linux and macOS bundles are currently experimental (pending real-device verification)** — please try them in a test notebook first. Sandboxed Linux SiYuan distributions (Flatpak / Snap / restricted AppImage) may block child-process auto-launch and `siyuan://` deep links; start `sh scripts/start-prod.sh` manually in a host terminal if needed.
> - **Read-Only Safety & Rollback**: Original textbook PDFs remain strictly read-only, auto-parsed caches stay isolated inside the project's `data/` and `.cache/` folders, and SiYuan notebooks are written to only when you explicitly promote an object or save notes into `/教材工作台/{Book} - 结构索引`. Because `uvicorn` is spawned detached, the background server on `127.0.0.1:8765` typically stays alive after closing SiYuan; to roll back cleanly, disable the plugin in SiYuan and terminate the process listening on port `8765`.

A non-intrusive launcher and custom tab container that brings **nonlinear mathematical textbook reading** into SiYuan Note: **Native PDF Layout + Object Anchors + 300 DPI Optical Slices + Multi-Context Side Workbench + Bidirectional SiYuan KaTeX Notes + Jump-Back Stack**.

## Highlights

- **Zero DOM Hacking**: Never modifies SiYuan's built-in PDF.js DOM. Embeds cleanly via official `addTab`, `open-menu-link`, and `open-asset` Plugin APIs.
- **Intercepted `hyperref` & 300 DPI Optical Slices**: Click formula/theorem citations like `(3.4)` without losing your current reading page—the referenced definition or equation pops up on the right at 300 DPI, supporting chained clicks inside slices.
- **Machine Base, Human Promotion**: Auto-parsed TOC and `hyperref` maps stay in local cache (`0` pollution to your notebooks). Only items you explicitly pin, annotate, or link as prerequisites become native SiYuan blocks (`custom-tb-*` attributes + native `((id "label"))` backlinks).
- **Manual Box-Select, Cross-Book Dependencies, Reading Sessions & DAG Graph**: Hold `Alt + Drag` on scanned/non-hyperref PDFs, link prerequisites across different textbooks, save/restore reading sessions, and inspect topological formula dependency graphs.

## Quick Setup (No Node.js Required)

1. Download your platform prebuilt bundle from [GitHub Releases](https://github.com/AK99501/siyuan-textbook-workbench/releases):
   - **Windows (verified)**: `siyuan-textbook-workbench-v0.5.0-windows-prebuilt.zip` → run `powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1`
   - **Linux / macOS (experimental)**: `...-linux-prebuilt.tar.gz` or `...-macos-prebuilt.tar.gz` → extract and run `sh scripts/setup.sh`
2. Check `.env` (`SIYUAN_DATA_DIR` and optional `SIYUAN_API_TOKEN`), then in SiYuan plugin settings point **Background Launcher Script Path** to `scripts\start-backend.cmd` (Windows) or `scripts/start-prod.sh` (macOS / Linux, experimental).
3. Right-click any `.pdf` link in SiYuan and choose **Open in Textbook Workbench**, or use the TopBar book icon.
