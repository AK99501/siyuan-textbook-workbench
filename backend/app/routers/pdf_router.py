from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, Response

from app.config import Settings, get_settings, resolve_safe_pdf_path
from app.models.pdf_schemas import (
    NormalizedBBox,
    PdfLinksResponse,
    PdfListResponse,
    PdfMetaResponse,
    PdfRegionInfoResponse,
)
from app.services.cache_store import LocalCacheStore
from app.services.pdf_engine import PdfEngineService

router = APIRouter(prefix="/api/v1/pdf", tags=["pdf"])


def get_pdf_engine(settings: Settings = Depends(get_settings)) -> PdfEngineService:
    store = LocalCacheStore(settings.cache_dir)
    return PdfEngineService(settings=settings, cache_store=store)


def _parse_bbox_param(bbox_str: str) -> NormalizedBBox:
    parts = [p.strip() for p in bbox_str.split(",")]
    if len(parts) != 4:
        raise HTTPException(
            status_code=400,
            detail="bbox 参数格式必须为 'x0,y0,x1,y1'（归一化浮点数）",
        )
    try:
        vals = tuple(float(x) for x in parts)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="bbox 含非法数值") from exc

    x0, y0, x1, y1 = vals
    if x1 <= x0 or y1 <= y0:
        raise HTTPException(status_code=400, detail="bbox 必须满足 x1 > x0 且 y1 > y0")
    return (x0, y0, x1, y1)


@router.get("/list", response_model=PdfListResponse)
def list_available_pdfs(
    engine: PdfEngineService = Depends(get_pdf_engine),
) -> PdfListResponse:
    return PdfListResponse(items=engine.list_pdfs())


@router.get("/raw")
def stream_raw_pdf(
    pdf: str = Query(..., description="相对路径，如 assets/book.pdf 或 samples/demo.pdf"),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    full_path, _, _ = resolve_safe_pdf_path(pdf, settings)
    # Starlette FileResponse 原生支持 HTTP Range / 206 Partial Content，供 PDF.js 高速流式加载
    return FileResponse(
        path=full_path,
        media_type="application/pdf",
        filename=full_path.name,
    )


@router.get("/meta", response_model=PdfMetaResponse)
def get_pdf_metadata(
    pdf: str = Query(..., description="相对路径，如 assets/book.pdf 或 samples/demo.pdf"),
    settings: Settings = Depends(get_settings),
    engine: PdfEngineService = Depends(get_pdf_engine),
) -> PdfMetaResponse:
    full_path, canonical, _ = resolve_safe_pdf_path(pdf, settings)
    return engine.get_meta(full_path, canonical)


@router.get("/links", response_model=PdfLinksResponse)
def get_pdf_internal_links(
    pdf: str = Query(..., description="相对路径，如 assets/book.pdf 或 samples/demo.pdf"),
    page: int | None = Query(None, ge=1, description="可选：仅查询指定 1-based 页码的热区"),
    settings: Settings = Depends(get_settings),
    engine: PdfEngineService = Depends(get_pdf_engine),
) -> PdfLinksResponse:
    full_path, canonical, _ = resolve_safe_pdf_path(pdf, settings)
    return engine.get_links(full_path, canonical, page=page)


@router.get("/slice")
def get_optical_slice(
    pdf: str = Query(..., description="相对路径，如 assets/book.pdf 或 samples/demo.pdf"),
    page: int = Query(..., ge=1, description="1-based 目标页码"),
    bbox: str = Query(..., description="归一化切片区域 x0,y0,x1,y1"),
    dpi: int = Query(300, ge=120, le=450, description="渲染 DPI，默认 300"),
    settings: Settings = Depends(get_settings),
    engine: PdfEngineService = Depends(get_pdf_engine),
) -> Response:
    full_path, _, _ = resolve_safe_pdf_path(pdf, settings)
    norm_bbox = _parse_bbox_param(bbox)
    try:
        png_bytes = engine.render_slice_png(
            pdf_path=full_path,
            page_1b=page,
            bbox=norm_bbox,
            dpi=dpi,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/region-info", response_model=PdfRegionInfoResponse)
def inspect_pdf_region(
    pdf: str = Query(..., description="教材相对路径"),
    page: int = Query(..., ge=1, description="1-based 页码"),
    bbox: str = Query(..., description="归一化选区 x0,y0,x1,y1"),
    settings: Settings = Depends(get_settings),
    engine: PdfEngineService = Depends(get_pdf_engine),
) -> PdfRegionInfoResponse:
    full_path, canonical, _ = resolve_safe_pdf_path(pdf, settings)
    norm_bbox = _parse_bbox_param(bbox)
    try:
        return engine.inspect_region(
            pdf_path=full_path,
            canonical_rel=canonical,
            page_1b=page,
            bbox=norm_bbox,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
