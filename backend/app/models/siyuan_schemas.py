from __future__ import annotations

import re
from typing import Literal
from pydantic import BaseModel, Field

from app.models.pdf_schemas import NormalizedBBox

TbObjectType = Literal["formula", "definition", "theorem", "figure", "excerpt"]

TB_TYPE_LABELS_CN: dict[TbObjectType, str] = {
    "formula": "公式",
    "definition": "定义",
    "theorem": "定理",
    "figure": "插图",
    "excerpt": "摘录",
}

_ANCHOR_RE = re.compile(
    r"^p(?P<page>\d+):(?P<x0>[0-9.]+),(?P<y0>[0-9.]+),(?P<x1>[0-9.]+),(?P<y1>[0-9.]+)$"
)


def format_tb_anchor(page: int, bbox: NormalizedBBox) -> str:
    return f"p{page}:{bbox[0]:.4f},{bbox[1]:.4f},{bbox[2]:.4f},{bbox[3]:.4f}"


def parse_tb_anchor(anchor: str) -> tuple[int, NormalizedBBox]:
    m = _ANCHOR_RE.match(anchor.strip())
    if not m:
        raise ValueError(f"非法 custom-tb-anchor 格式: {anchor!r}")
    page = max(1, int(m.group("page")))
    bbox: NormalizedBBox = (
        round(float(m.group("x0")), 4),
        round(float(m.group("y0")), 4),
        round(float(m.group("x1")), 4),
        round(float(m.group("y1")), 4),
    )
    return page, bbox


def infer_default_tb_type(label: str) -> TbObjectType:
    low = label.lower()
    if "定义" in label or "def" in low:
        return "definition"
    if any(k in label for k in ("定理", "引理", "命题", "推论")) or any(
        k in low for k in ("theorem", "thm", "lemma", "proposition", "corollary")
    ):
        return "theorem"
    if "图" in label or "fig" in low:
        return "figure"
    if "公式" in label or "式" in label or "(" in label or "eq" in low:
        return "formula"
    return "excerpt"


class SiyuanNotebookItem(BaseModel):
    id: str
    name: str
    closed: bool = False


class SiyuanStatusResponse(BaseModel):
    connected: bool
    auth_ok: bool
    version: str = ""
    api_url: str
    notebooks: list[SiyuanNotebookItem] = Field(default_factory=list)
    default_notebook_id: str | None = None
    error: str | None = None


class PromotedObjectItem(BaseModel):
    block_id: str
    index_doc_id: str = ""
    siyuan_uri: str
    type: TbObjectType
    label: str
    pdf: str
    anchor: str
    page: int
    bbox: NormalizedBBox
    deps: list[str] = Field(default_factory=list)
    note_md: str = ""
    attrs: dict[str, str] = Field(default_factory=dict)
    updated_at: str = ""


class ObjectListResponse(BaseModel):
    pdf: str
    index_doc_id: str | None = None
    index_doc_hpath: str | None = None
    notebook_id: str | None = None
    objects: list[PromotedObjectItem] = Field(default_factory=list)
    external_dep_objects: list[PromotedObjectItem] = Field(default_factory=list)
    total_count: int = 0
    limit: int = 2000
    truncated: bool = False
    near_limit: bool = False
    warning: str | None = None


class GlobalObjectSearchResponse(BaseModel):
    total: int
    objects: list[PromotedObjectItem] = Field(default_factory=list)
    limit: int = 500
    truncated: bool = False
    warning: str | None = None


class GraphNodeItem(BaseModel):
    id: str
    label: str
    type: TbObjectType
    pdf: str
    book_name: str
    page: int
    bbox: NormalizedBBox
    has_note: bool
    is_external: bool = False
    layer: int = 0


class GraphEdgeItem(BaseModel):
    source: str = Field(..., description="前置依赖对象 block_id")
    target: str = Field(..., description="当前结论对象 block_id")


class DependencyGraphResponse(BaseModel):
    pdf: str
    nodes: list[GraphNodeItem] = Field(default_factory=list)
    edges: list[GraphEdgeItem] = Field(default_factory=list)
    truncated: bool = False
    warning: str | None = None


class PromoteObjectRequest(BaseModel):
    pdf: str
    type: TbObjectType | None = None
    label: str
    page: int = Field(..., ge=1)
    bbox: NormalizedBBox
    deps: list[str] = Field(default_factory=list)
    note_md: str = ""
    notebook_id: str | None = None


class UpdateObjectRequest(BaseModel):
    type: TbObjectType | None = None
    label: str | None = None
    page: int | None = None
    bbox: NormalizedBBox | None = None
    deps: list[str] | None = None
    note_md: str | None = None


class BacklinkItem(BaseModel):
    block_id: str
    doc_hpath: str = ""
    content_preview: str = ""


class ObjectDetailResponse(BaseModel):
    object: PromotedObjectItem
    upstream_deps: list[PromotedObjectItem] = Field(default_factory=list)
    dependents: list[PromotedObjectItem] = Field(default_factory=list)
    backlinks: list[BacklinkItem] = Field(default_factory=list)
    dependents_limit: int = 200
    dependents_truncated: bool = False
    backlinks_total: int = 0
    backlinks_limit: int = 100
    backlinks_truncated: bool = False
    warning: str | None = None
