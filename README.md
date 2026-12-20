# 非线性数学教材阅读工作台 (SiYuan Textbook Workbench)

面向数理教材构建的 **「PDF 原貌 + 对象锚点 + 多上下文工作台 + 思源双向笔记 + 回跳栈」** 非线性阅读系统。

## 目录结构

- `backend/`：本地 Python 中间层（FastAPI + PyMuPDF `fitz`，默认监听 `http://127.0.0.1:8765`）
- `frontend/`：独立 Web 阅读工作台（React + Vite + TypeScript + 原生 `PDF.js`）
- `plugin/`：思源极薄启动器插件（Phase 3 实现，绝不侵入思源内置 PDF DOM）
- `data/`：本地运行缓存与测试教材样本（严格隔离于 `D:` 盘，已忽略入库）
- `scripts/`：环境初始化与开发启动脚本（强制隔离 pip/npm/tmp 缓存到项目 `.cache/`）

## 快速启动（Phase 1 MVP）

1. 初始化环境与依赖（首次执行）：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1
   ```
2. 一键启动前后端开发服务：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1
   ```
   - 后端健康检查：`http://127.0.0.1:8765/health`
   - 前端工作台：`http://127.0.0.1:5173`
3. 运行 Phase 1 自动化接口验收测试：
   ```powershell
   .\backend\.venv\Scripts\python.exe .\backend\tests\verify_phase1.py
   ```
