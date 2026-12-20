from __future__ import annotations

import json
import os
import re
import time
import uuid
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.config import Settings, get_settings, resolve_safe_pdf_path
from app.models.pdf_schemas import NormalizedBBox
from app.models.siyuan_schemas import TbObjectType

router = APIRouter(prefix="/api/v1/sessions", tags=["reading-sessions"])


class SessionCardSnapshot(BaseModel):
    cardId: str
    pdf: str
    objType: TbObjectType = "formula"
    label: str
    targetPage: int = Field(..., ge=1)
    bbox: NormalizedBBox
    sourcePage: int | None = None
    sourceBBox: NormalizedBBox | None = None
    previewText: str = ""
    pinned: bool = False
    collapsed: bool = False
    blockId: str | None = None
    siyuanUri: str | None = None
    deps: list[str] = Field(default_factory=list)
    noteMd: str = ""
    createdAt: float = 0.0


class SessionJumpNodeSnapshot(BaseModel):
    nodeId: str
    title: str
    originPage: int = Field(..., ge=1)
    originScrollTop: float = 0.0
    originHighlightBBox: NormalizedBBox | None = None
    targetCardId: str | None = None
    targetPage: int | None = None
    timestamp: float = 0.0


class ReadingSessionItem(BaseModel):
    session_id: str
    name: str
    pdf: str
    main_page: int = Field(..., ge=1)
    scroll_top: float = 0.0
    zoom: float = 1.2
    jump_stack: list[SessionJumpNodeSnapshot] = Field(default_factory=list)
    cards: list[SessionCardSnapshot] = Field(default_factory=list)
    saved_at: float


class SaveSessionRequest(BaseModel):
    session_id: str | None = None
    name: str
    pdf: str
    main_page: int = Field(..., ge=1)
    scroll_top: float = 0.0
    zoom: float = 1.2
    jump_stack: list[SessionJumpNodeSnapshot] = Field(default_factory=list)
    cards: list[SessionCardSnapshot] = Field(default_factory=list)


class SessionListResponse(BaseModel):
    sessions: list[ReadingSessionItem] = Field(default_factory=list)


def _safe_session_file(sessions_dir: Path, session_id: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9_\-]{4,64}", session_id):
        raise HTTPException(status_code=400, detail="非法 session_id 格式")
    return sessions_dir / f"{session_id}.json"


@router.get("", response_model=SessionListResponse)
def list_reading_sessions(
    pdf: str | None = Query(None, description="可选：仅筛选指定教材的阅读会话"),
    settings: Settings = Depends(get_settings),
) -> SessionListResponse:
    filter_pdf: str | None = None
    if pdf:
        try:
            _, filter_pdf, _ = resolve_safe_pdf_path(pdf, settings)
        except Exception:
            filter_pdf = pdf.strip()

    items: list[ReadingSessionItem] = []
    for fp in settings.sessions_dir.glob("*.json"):
        try:
            raw = json.loads(fp.read_text(encoding="utf-8"))
            session = ReadingSessionItem.model_validate(raw)
            if filter_pdf and session.pdf != filter_pdf:
                continue
            items.append(session)
        except Exception:
            continue

    items.sort(key=lambda s: s.saved_at, reverse=True)
    return SessionListResponse(sessions=items)


@router.post("", response_model=ReadingSessionItem)
def save_reading_session(
    req: SaveSessionRequest,
    settings: Settings = Depends(get_settings),
) -> ReadingSessionItem:
    _, canonical_pdf, _ = resolve_safe_pdf_path(req.pdf, settings)
    sid = req.session_id or f"sess-{int(time.time())}-{uuid.uuid4().hex[:6]}"
    target_file = _safe_session_file(settings.sessions_dir, sid)

    item = ReadingSessionItem(
        session_id=sid,
        name=req.name.strip() or f"{Path(canonical_pdf).stem} p.{req.main_page}",
        pdf=canonical_pdf,
        main_page=req.main_page,
        scroll_top=req.scroll_top,
        zoom=req.zoom,
        jump_stack=req.jump_stack,
        cards=req.cards,
        saved_at=round(time.time(), 2),
    )

    tmp_file = settings.sessions_dir / f".{sid}.{os.getpid()}.tmp"
    tmp_file.write_text(
        json.dumps(item.model_dump(), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    tmp_file.replace(target_file)
    return item


@router.delete("/{session_id}")
def delete_reading_session(
    session_id: str,
    settings: Settings = Depends(get_settings),
) -> dict[str, bool | str]:
    target_file = _safe_session_file(settings.sessions_dir, session_id)
    if not target_file.is_file():
        raise HTTPException(status_code=404, detail="阅读会话不存在")
    target_file.unlink()
    return {"deleted": True, "session_id": session_id}
