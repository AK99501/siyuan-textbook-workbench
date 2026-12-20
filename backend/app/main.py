from __future__ import annotations

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import Settings, get_settings
from app.models.pdf_schemas import HealthResponse
from app.routers.object_router import router as object_router
from app.routers.pdf_router import router as pdf_router
from app.services.siyuan_client import SiyuanClientService

app = FastAPI(
    title="SiYuan Nonlinear Math Textbook Workbench API",
    version="0.2.0-phase2",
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
    allow_origin_regex=r"^http://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(pdf_router)
app.include_router(object_router)


@app.get("/health", response_model=HealthResponse)
def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    sy_ok = SiyuanClientService(settings).ping_quick()
    return HealthResponse(
        status="ok",
        version="0.2.0-phase2",
        siyuan_data_dir=str(settings.siyuan_data_dir),
        assets_dir_exists=settings.assets_dir.is_dir(),
        samples_dir_exists=settings.samples_dir.is_dir(),
        cache_dir=str(settings.cache_dir),
        siyuan_reachable=sy_ok,
    )
