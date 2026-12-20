from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from app.config import Settings, get_settings, resolve_safe_pdf_path
from app.routers.pdf_router import get_pdf_engine
from app.services.ai_ocr_extension import (
    AiOcrExtensionService,
    AssistDerivationRequest,
    AssistDerivationResponse,
    ExtensionProviderStatus,
    OcrSliceRequest,
    OcrSliceResponse,
)
from app.services.pdf_engine import PdfEngineService

router = APIRouter(prefix="/api/v1/extensions", tags=["ocr-ai-extensions"])


def get_extension_service(
    settings: Settings = Depends(get_settings),
    pdf_engine: PdfEngineService = Depends(get_pdf_engine),
) -> AiOcrExtensionService:
    return AiOcrExtensionService(settings=settings, pdf_engine=pdf_engine)


@router.get("/providers", response_model=ExtensionProviderStatus)
def list_extension_providers(
    svc: AiOcrExtensionService = Depends(get_extension_service),
) -> ExtensionProviderStatus:
    return svc.get_provider_status()


@router.post("/ocr-slice", response_model=OcrSliceResponse)
def ocr_extract_slice(
    req: OcrSliceRequest,
    settings: Settings = Depends(get_settings),
    svc: AiOcrExtensionService = Depends(get_extension_service),
) -> OcrSliceResponse:
    full_path, canonical, _ = resolve_safe_pdf_path(req.pdf, settings)
    try:
        return svc.run_ocr_on_slice(full_path, canonical, req.page, req.bbox)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/assist-derivation", response_model=AssistDerivationResponse)
def assist_math_derivation(
    req: AssistDerivationRequest,
    settings: Settings = Depends(get_settings),
    svc: AiOcrExtensionService = Depends(get_extension_service),
) -> AssistDerivationResponse:
    full_path, canonical, _ = resolve_safe_pdf_path(req.pdf, settings)
    try:
        return svc.assist_derivation(full_path, canonical, req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
