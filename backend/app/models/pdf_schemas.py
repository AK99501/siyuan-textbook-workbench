from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field

NormalizedBBox = tuple[float, float, float, float]
NormalizedPoint = tuple[float, float]


class HealthResponse(BaseModel):
    status: str = "ok"
    version: str = "0.4.0-phase4"
    siyuan_data_dir: str
    assets_dir_exists: bool
    samples_dir_exists: bool
    cache_dir: str
    siyuan_reachable: bool = False


class PdfListItem(BaseModel):
    pdf: str = Field(..., description="相对路径，如 assets/xxx.pdf 或 samples/xxx.pdf")
    source: Literal["assets", "samples"]
    name: str
    size_mb: float
    mtime: float


class PdfListResponse(BaseModel):
    items: list[PdfListItem]


class PageSizeItem(BaseModel):
    page: int = Field(..., description="1-based 页码")
    width_pt: float
    height_pt: float


class TocNode(BaseModel):
    title: str
    level: int
    page: int = Field(..., description="1-based 目标页码")
    dest_y: float = Field(0.0, description="目标页左上角归一化纵向位置 [0..1]")
    children: list["TocNode"] = Field(default_factory=list)


TocNode.model_rebuild()


class PdfMetaResponse(BaseModel):
    pdf: str
    pdf_hash: str
    title: str
    page_count: int
    total_internal_links: int
    page_sizes: list[PageSizeItem]
    toc: list[TocNode]


class InternalLinkItem(BaseModel):
    link_id: str
    source_page: int = Field(..., description="1-based 来源页码")
    source_bbox: NormalizedBBox = Field(..., description="来源热区左上角归一化矩形 [x0,y0,x1,y1]")
    target_page: int = Field(..., description="1-based 目标页码")
    target_point: NormalizedPoint = Field(..., description="目标锚点归一化坐标 [tx,ty]")
    target_bbox: NormalizedBBox = Field(..., description="智能推断的目标语义块归一化切片矩形 [x0,y0,x1,y1]")
    hint_label: str = Field(..., description="引用候选标签，如 公式 (3.4) / 定理 2.1")
    target_preview: str = Field("", description="目标区域文本摘要，供悬停预览与快速核对")


class PdfLinksResponse(BaseModel):
    pdf: str
    pdf_hash: str
    page: int | None = None
    total_count: int
    links: list[InternalLinkItem]


class PdfRegionInfoResponse(BaseModel):
    pdf: str
    page: int
    bbox: NormalizedBBox
    extracted_text: str
    suggested_label: str
    suggested_type: Literal["formula", "definition", "theorem", "figure", "excerpt"]
    is_scanned_or_empty_text: bool
