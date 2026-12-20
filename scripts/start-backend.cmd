@echo off
setlocal
set "PROJECT_ROOT=D:\Projects\siyuan-textbook-workbench"
set "PIP_CACHE_DIR=%PROJECT_ROOT%\.cache\pip"
set "PYTHONPYCACHEPREFIX=%PROJECT_ROOT%\.cache\pycache"
set "TEMP=%PROJECT_ROOT%\.cache\tmp"
set "TMP=%PROJECT_ROOT%\.cache\tmp"

if not exist "%PROJECT_ROOT%\.cache\tmp" mkdir "%PROJECT_ROOT%\.cache\tmp"

cd /d "%PROJECT_ROOT%\backend"
"%PROJECT_ROOT%\backend\.venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8765 > "%PROJECT_ROOT%\.cache\backend.log" 2>&1
