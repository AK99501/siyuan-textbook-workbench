# Nonlinear Math Textbook Reading Workbench (SiYuan Launcher Plugin)

A non-intrusive launcher and custom tab container that brings **nonlinear mathematical textbook reading** into SiYuan Note: **Native PDF Layout + Object Anchors + 300 DPI Optical Slices + Multi-Context Side Workbench + Bidirectional SiYuan KaTeX Notes + Jump-Back Stack**.

## Highlights

- **Zero DOM Hacking**: Never modifies SiYuan's built-in PDF.js DOM. Embeds cleanly via official `addTab`, `open-menu-link`, and `open-asset` Plugin APIs.
- **Intercepted `hyperref` & 300 DPI Optical Slices**: Click formula/theorem citations like `(3.4)` without losing your current reading page—the referenced definition or equation pops up on the right at 300 DPI, supporting chained clicks inside slices.
- **Machine Base, Human Promotion**: Auto-parsed TOC and `hyperref` maps stay in local cache (`0` pollution to your notebooks). Only items you explicitly pin, annotate, or link as prerequisites become native SiYuan blocks (`custom-tb-*` attributes + native `((id "label"))` backlinks).
- **Manual Box-Select, Cross-Book Dependencies, Reading Sessions & DAG Graph**: Hold `Alt + Drag` on scanned/non-hyperref PDFs, link prerequisites across different textbooks, save/restore reading sessions, and inspect topological formula dependency graphs.

## Quick Setup

1. Download the prebuilt bundle from [GitHub Releases](https://github.com/AK99501/siyuan-textbook-workbench/releases) and run `scripts/setup.ps1` (Windows) or `scripts/start-prod.sh` (macOS/Linux).
2. In SiYuan plugin settings, point **Background Launcher Script Path** to `scripts\start-backend.cmd` (or `scripts/start-prod.sh`) for automatic silent startup when opening a textbook tab.
3. Right-click any `.pdf` link in SiYuan and choose **Open in Textbook Workbench**, or use the TopBar book icon.
