from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.config import Settings, get_settings, resolve_safe_pdf_path
from app.models.siyuan_schemas import (
    DependencyGraphResponse,
    GlobalObjectSearchResponse,
    ObjectDetailResponse,
    ObjectListResponse,
    PromoteObjectRequest,
    PromotedObjectItem,
    SiyuanStatusResponse,
    UpdateObjectRequest,
)
from app.services.siyuan_client import SiyuanClientService

router = APIRouter(prefix="/api/v1", tags=["siyuan-objects"])


def get_siyuan_service(
    settings: Settings = Depends(get_settings),
) -> SiyuanClientService:
    return SiyuanClientService(settings=settings)


@router.get("/siyuan/status", response_model=SiyuanStatusResponse)
def get_siyuan_status(
    svc: SiyuanClientService = Depends(get_siyuan_service),
) -> SiyuanStatusResponse:
    return svc.get_status()


@router.get("/objects", response_model=ObjectListResponse)
def list_promoted_objects(
    pdf: str = Query(..., description="教材相对路径，如 assets/book.pdf 或 samples/xxx.pdf"),
    settings: Settings = Depends(get_settings),
    svc: SiyuanClientService = Depends(get_siyuan_service),
) -> ObjectListResponse:
    _, canonical, _ = resolve_safe_pdf_path(pdf, settings)
    return svc.list_objects(canonical)


@router.get("/objects/search/all", response_model=GlobalObjectSearchResponse)
def search_all_cross_book_objects(
    q: str = Query("", description="搜索关键词（匹配标签、书名、笔记或类型）"),
    exclude_pdf: str | None = Query(None, description="可选：排除当前教材自身，仅看跨书对象"),
    limit: int | None = Query(None, ge=1, le=2000, description="可选：单次最大返回条数（默认 500）"),
    settings: Settings = Depends(get_settings),
    svc: SiyuanClientService = Depends(get_siyuan_service),
) -> GlobalObjectSearchResponse:
    excl_canonical: str | None = None
    if exclude_pdf:
        try:
            _, excl_canonical, _ = resolve_safe_pdf_path(exclude_pdf, settings)
        except Exception:
            excl_canonical = exclude_pdf.strip()
    return svc.search_all_objects(query=q, exclude_pdf=excl_canonical, limit=limit)


@router.post("/objects/promote", response_model=PromotedObjectItem)
def promote_object_to_siyuan(
    req: PromoteObjectRequest,
    settings: Settings = Depends(get_settings),
    svc: SiyuanClientService = Depends(get_siyuan_service),
) -> PromotedObjectItem:
    _, canonical, _ = resolve_safe_pdf_path(req.pdf, settings)
    req.pdf = canonical
    return svc.promote_object(req)


@router.get("/objects/{block_id}", response_model=ObjectDetailResponse)
def get_promoted_object_detail(
    block_id: str,
    svc: SiyuanClientService = Depends(get_siyuan_service),
) -> ObjectDetailResponse:
    return svc.get_object_detail(block_id)


@router.patch("/objects/{block_id}", response_model=PromotedObjectItem)
def update_promoted_object(
    block_id: str,
    req: UpdateObjectRequest,
    svc: SiyuanClientService = Depends(get_siyuan_service),
) -> PromotedObjectItem:
    return svc.update_object(block_id, req)


@router.get("/graph", response_model=DependencyGraphResponse)
def get_formula_dependency_graph(
    pdf: str = Query(..., description="目标教材相对路径"),
    include_cross_book: bool = Query(True, description="是否包含跨教材上游/下游依赖节点"),
    settings: Settings = Depends(get_settings),
    svc: SiyuanClientService = Depends(get_siyuan_service),
) -> DependencyGraphResponse:
    _, canonical, _ = resolve_safe_pdf_path(pdf, settings)
    return svc.build_dependency_graph(canonical, include_cross_book=include_cross_book)
