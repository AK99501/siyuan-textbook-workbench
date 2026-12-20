from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.config import Settings, get_settings, resolve_safe_pdf_path
from app.models.siyuan_schemas import (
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
