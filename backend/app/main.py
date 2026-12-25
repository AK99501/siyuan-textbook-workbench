from __future__ import annotations

from pathlib import Path
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import PROJECT_ROOT, Settings, get_settings
from app.models.pdf_schemas import HealthResponse
from app.routers.extension_router import router as extension_router
from app.routers.object_router import router as object_router
from app.routers.pdf_router import router as pdf_router
from app.routers.session_router import router as session_router
from app.services.siyuan_client import SiyuanClientService

APP_VERSION = "0.5.0"

app = FastAPI(
    title="SiYuan Nonlinear Math Textbook Workbench API",
    version=APP_VERSION,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:8765",
        "http://localhost:8765",
        "http://127.0.0.1:6806",
    ],
    allow_origin_regex=r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(pdf_router)
app.include_router(object_router)
app.include_router(session_router)
app.include_router(extension_router)


@app.get("/health", response_model=HealthResponse)
def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    sy_ok = SiyuanClientService(settings).ping_quick()
    return HealthResponse(
        status="ok",
        version=APP_VERSION,
        siyuan_data_dir=str(settings.siyuan_data_dir),
        assets_dir_exists=settings.assets_dir.is_dir(),
        samples_dir_exists=settings.samples_dir.is_dir(),
        cache_dir=str(settings.cache_dir),
        siyuan_reachable=sy_ok,
    )


# ==================== 生产模式单进程静态托管 (frontend/dist) ====================
FRONTEND_DIST_DIR: Path = PROJECT_ROOT / "frontend" / "dist"
FRONTEND_ASSETS_DIR: Path = FRONTEND_DIST_DIR / "assets"
FRONTEND_PDFJS_DIST_DIR: Path = FRONTEND_DIST_DIR / "pdfjs"
NODE_PDFJS_DIR: Path = PROJECT_ROOT / "frontend" / "node_modules" / "pdfjs-dist"

if FRONTEND_ASSETS_DIR.is_dir():
    app.mount(
        "/assets",
        StaticFiles(directory=str(FRONTEND_ASSETS_DIR)),
        name="frontend-assets",
    )

# 托管 pdfjs-dist 离线 CMap (.bcmap) 与 standard_fonts，解决无 /ToUnicode 的 Adobe-GB1 CID 中文字体渲染
if FRONTEND_PDFJS_DIST_DIR.is_dir():
    app.mount(
        "/pdfjs",
        StaticFiles(directory=str(FRONTEND_PDFJS_DIST_DIR)),
        name="frontend-pdfjs",
    )
elif NODE_PDFJS_DIR.is_dir():
    if (NODE_PDFJS_DIR / "cmaps").is_dir():
        app.mount(
            "/pdfjs/cmaps",
            StaticFiles(directory=str(NODE_PDFJS_DIR / "cmaps")),
            name="node-pdfjs-cmaps",
        )
    if (NODE_PDFJS_DIR / "standard_fonts").is_dir():
        app.mount(
            "/pdfjs/standard_fonts",
            StaticFiles(directory=str(NODE_PDFJS_DIR / "standard_fonts")),
            name="node-pdfjs-standard-fonts",
        )


@app.get("/", include_in_schema=False)
@app.get("/workbench", include_in_schema=False)
def serve_workbench_spa() -> FileResponse:
    index_file = FRONTEND_DIST_DIR / "index.html"
    if not index_file.is_file():
        raise HTTPException(
            status_code=503,
            detail="前端静态产物尚未构建，请在 frontend 目录运行 npm run build 或使用 scripts/dev.ps1 开发模式",
        )
    return FileResponse(index_file, media_type="text/html")
