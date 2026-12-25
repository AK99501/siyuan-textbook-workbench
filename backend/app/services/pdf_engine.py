from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pymupdf

from app.config import Settings
from app.models.pdf_schemas import (
    InternalLinkItem,
    NormalizedBBox,
    PageSizeItem,
    PdfLinksResponse,
    PdfListItem,
    PdfMetaResponse,
    PdfRegionInfoResponse,
    TocNode,
)
from app.services.cache_store import LocalCacheStore, compute_pdf_hash

CACHE_SCHEMA_VERSION = "v2"

_FIGURE_CAPTION_RE = re.compile(r"^(Figure|Fig\.?|图)\s*[\dA-Za-z.\-]+", re.IGNORECASE)
_HEADER_START_RE = re.compile(
    r"^(定义|定理|引理|命题|推论|公理|例|注|Definition|Theorem|Lemma|Proposition|Corollary|Remark|Example|\d+\.\d+)\b",
    re.IGNORECASE,
)


@dataclass
class _TextBlock:
    x0: float
    y0: float
    x1: float
    y1: float
    text: str


@dataclass
class _TargetPageLayout:
    width: float
    height: float
    rect_x0: float
    rect_y0: float
    col_x0: float
    col_x1: float
    blocks: list[_TextBlock]
    drawing_rects: list[tuple[float, float, float, float]]


def _clamp01(val: float) -> float:
    return round(min(1.0, max(0.0, val)), 4)


def _dest_point_top_left(dest: dict[str, Any], rect: pymupdf.Rect) -> tuple[float, float]:
    """Convert PyMuPDF link/TOC destination point to top-left page points.

    Note: PyMuPDF leaves `to.y` in raw PDF bottom-left coordinates when
    `kind == LINK_NAMED` (4), while `LINK_GOTO` (1) is already top-left.
    """
    w = max(1.0, float(rect.width))
    h = max(1.0, float(rect.height))
    pt = dest.get("to")
    if pt is None:
        return (0.0, 0.0)

    tx = float(pt.x) - float(rect.x0)
    raw_y = float(pt.y)
    if dest.get("kind") == pymupdf.LINK_NAMED:
        ty = h - (raw_y - float(rect.y0))
    else:
        ty = raw_y - float(rect.y0)

    return (max(0.0, min(w, tx)), max(0.0, min(h, ty)))


def _build_page_layout(page: pymupdf.Page) -> _TargetPageLayout:
    rect = page.rect
    w = max(1.0, float(rect.width))
    h = max(1.0, float(rect.height))
    rx0, ry0 = float(rect.x0), float(rect.y0)

    blocks: list[_TextBlock] = []
    for raw in page.get_text("blocks"):
        if len(raw) >= 7 and raw[6] != 0:
            continue
        txt = str(raw[4]).strip()
        if not txt:
            continue
        bx0 = max(0.0, float(raw[0]) - rx0)
        by0 = max(0.0, float(raw[1]) - ry0)
        bx1 = min(w, float(raw[2]) - rx0)
        by1 = min(h, float(raw[3]) - ry0)
        if bx1 > bx0 and by1 > by0:
            blocks.append(_TextBlock(bx0, by0, bx1, by1, txt))

    blocks.sort(key=lambda b: (b.y0, b.x0))

    # 计算正文版心水平宽度，保证居中公式和右侧公式编号同时完整落入切片
    body_blocks = [b for b in blocks if 0.07 * h <= b.y0 <= 0.91 * h]
    if body_blocks:
        min_x = min(b.x0 for b in body_blocks) - 16.0
        max_x = max(b.x1 for b in body_blocks) + 16.0
        col_x0 = max(0.0, min(min_x, 0.09 * w))
        col_x1 = min(w, max(max_x, 0.91 * w))
    else:
        col_x0 = 0.07 * w
        col_x1 = 0.93 * w

    drawing_rects: list[tuple[float, float, float, float]] = []
    try:
        for img_info in page.get_image_info():
            bb = img_info.get("bbox")
            if bb:
                drawing_rects.append(
                    (
                        max(0.0, float(bb[0]) - rx0),
                        max(0.0, float(bb[1]) - ry0),
                        min(w, float(bb[2]) - rx0),
                        min(h, float(bb[3]) - ry0),
                    )
                )
        for drw in page.get_drawings():
            r = drw.get("rect")
            if r and (r.width > 8 or r.height > 8):
                drawing_rects.append(
                    (
                        max(0.0, float(r.x0) - rx0),
                        max(0.0, float(r.y0) - ry0),
                        min(w, float(r.x1) - rx0),
                        min(h, float(r.y1) - ry0),
                    )
                )
    except Exception:
        pass

    return _TargetPageLayout(
        width=w,
        height=h,
        rect_x0=rx0,
        rect_y0=ry0,
        col_x0=col_x0,
        col_x1=col_x1,
        blocks=blocks,
        drawing_rects=drawing_rects,
    )


def _infer_target_slice(
    layout: _TargetPageLayout, ty: float
) -> tuple[NormalizedBBox, str]:
    """Infer a crisp semantic bounding box around a hyperref point target."""
    w, h = layout.width, layout.height
    body_blocks = [
        b for b in layout.blocks if not (b.y1 < 0.088 * h or b.y0 > 0.925 * h)
    ]

    if ty <= 0.04 * h or not body_blocks:
        y_top = 0.088 * h
        y_bot = min(0.35 * h, y_top + 210.0)
        preview = " ".join(
            b.text.replace("\n", " ")
            for b in body_blocks
            if b.y0 < y_bot
        )[:90]
        return (
            (
                _clamp01(layout.col_x0 / w),
                _clamp01(y_top / h),
                _clamp01(layout.col_x1 / w),
                _clamp01(y_bot / h),
            ),
            preview.strip(),
        )

    # 寻找最贴近锚点 ty 的起始文本块（LaTeX \hypertarget 常位于首行上方 0~16pt）
    anchor_idx: int | None = None
    for idx, blk in enumerate(body_blocks):
        if (blk.y0 - 20.0) <= ty <= (blk.y1 + 8.0):
            anchor_idx = idx
            break
        if blk.y0 >= ty - 6.0:
            anchor_idx = idx
            break

    if anchor_idx is None:
        anchor_idx = len(body_blocks) - 1

    anchor_blk = body_blocks[anchor_idx]

    # 特判：若目标锚点落在插图标题（如 "Figure 1.6: ..." / "图 2.3 ..."），向上包揽插图本体并避开页眉横线
    if _FIGURE_CAPTION_RE.match(anchor_blk.text.strip()):
        prev_text_bottom = (
            body_blocks[anchor_idx - 1].y1 + 8.0
            if anchor_idx > 0
            else 0.092 * h
        )
        above_drawings = [
            r[1]
            for r in layout.drawing_rects
            if max(0.092 * h, prev_text_bottom - 12.0) <= r[1] < anchor_blk.y0
            and r[3] <= anchor_blk.y1 + 12.0
        ]
        if above_drawings:
            fig_top = max(0.092 * h, min(above_drawings) - 8.0)
        else:
            fig_top = max(0.092 * h, max(prev_text_bottom, anchor_blk.y0 - 210.0))
        fig_bot = min(0.94 * h, anchor_blk.y1 + 12.0)
        preview = re.sub(r"\s+", " ", anchor_blk.text).strip()[:90]
        return (
            (
                _clamp01(layout.col_x0 / w),
                _clamp01(fig_top / h),
                _clamp01(layout.col_x1 / w),
                _clamp01(fig_bot / h),
            ),
            preview,
        )

    # 常规公式 / 定义 / 定理 / 章节切片推断
    y_top = max(0.085 * h, min(ty - 12.0, anchor_blk.y0 - 8.0))
    # 防止上边界半截切穿前一个文本块的文字行：吸附到行间留白或包揽短引导句
    for prev_blk in body_blocks[:anchor_idx]:
        if (prev_blk.y0 - 3.0) < y_top < (prev_blk.y1 + 2.0):
            if (prev_blk.y1 - prev_blk.y0) <= 34.0:
                y_top = max(0.085 * h, prev_blk.y0 - 6.0)
            else:
                y_top = min(anchor_blk.y0 - 4.0, prev_blk.y1 + 3.0)

    y_bot = max(anchor_blk.y1, ty + 44.0)
    collected_texts = [anchor_blk.text]

    for next_blk in body_blocks[anchor_idx + 1 :]:
        gap = next_blk.y0 - y_bot
        projected_h = next_blk.y1 - y_top
        if gap > 22.0 or projected_h > 215.0:
            break
        if (y_bot - y_top) >= 82.0 and _HEADER_START_RE.match(next_blk.text.strip()):
            break
        y_bot = max(y_bot, next_blk.y1)
        collected_texts.append(next_blk.text)

    if (y_bot - y_top) < 80.0:
        desired_bot = min(0.94 * h, y_top + 84.0)
        # 防止下边界半截切穿下方相邻段落首行
        for blk in body_blocks[anchor_idx + 1 :]:
            if (blk.y0 - 2.0) < desired_bot < (blk.y1 + 2.0):
                desired_bot = max(y_bot + 8.0, blk.y0 - 4.0)
                break
        y_bot = desired_bot
    else:
        y_bot = min(0.94 * h, y_bot + 10.0)

    preview = re.sub(r"\s+", " ", " ".join(collected_texts)).strip()[:95]
    bbox: NormalizedBBox = (
        _clamp01(layout.col_x0 / w),
        _clamp01(y_top / h),
        _clamp01(layout.col_x1 / w),
        _clamp01(y_bot / h),
    )
    return bbox, preview


def _clean_balanced_token(raw: str) -> str:
    txt = re.sub(r"\s+", " ", raw).strip()
    if txt.startswith("(") and ")" not in txt:
        txt = txt[1:].strip()
    if txt.endswith(")") and "(" not in txt:
        txt = txt[:-1].strip()
    return txt


def _build_hint_label(
    src_page: pymupdf.Page,
    from_rect: pymupdf.Rect,
    target_page_1b: int,
    target_preview: str,
) -> str:
    w = src_page.rect.width
    expanded = pymupdf.Rect(
        max(0.0, from_rect.x0 - 1.5),
        max(0.0, from_rect.y0 - 1.5),
        min(w, from_rect.x1 + 1.5),
        from_rect.y1 + 1.5,
    )
    raw_token = _clean_balanced_token(src_page.get_textbox(expanded))

    ctx_rect = pymupdf.Rect(
        max(0.0, from_rect.x0 - 46.0),
        max(0.0, from_rect.y0 - 2.0),
        min(w, from_rect.x1 + 14.0),
        from_rect.y1 + 2.0,
    )
    line_ctx = re.sub(r"\s+", " ", src_page.get_textbox(ctx_rect)).strip()

    # 1. 若目标切片本身就是明确的图题/定义/定理标题，优先结合编号命名
    fig_m = _FIGURE_CAPTION_RE.match(target_preview)
    if fig_m:
        short_fig = target_preview.split(":")[0].split("：")[0].strip()
        return short_fig[:26]

    for kw_cn, kw_en in [
        ("定义", "Definition"),
        ("定理", "Theorem"),
        ("引理", "Lemma"),
        ("命题", "Proposition"),
        ("推论", "Corollary"),
    ]:
        if target_preview.startswith(kw_cn) or target_preview.lower().startswith(
            kw_en.lower()
        ):
            head = target_preview.split(" ")[0:2]
            joined = " ".join(head).rstrip(".:：。").strip()
            if joined:
                return joined[:24]

    if not raw_token:
        return f"p.{target_page_1b} 引用"

    if len(raw_token) > 22:
        return raw_token[:22] + "…"

    # 2. 根据上下文前缀识别公式 / 定理 / 定义 / 图表
    prefix_patterns = [
        (r"(公式|方程|式|Eq\.?|Equation)\s*\(?$", "公式"),
        (r"(定义|Def\.?|Definition)\s*$", "定义"),
        (r"(定理|Thm\.?|Theorem)\s*$", "定理"),
        (r"(引理|Lemma)\s*$", "引理"),
        (r"(图|Fig\.?|Figure)\s*\(?$", "图"),
        (r"(表|Table)\s*$", "表"),
        (r"(节|章|§|Section|Chapter)\s*$", "章节"),
    ]
    left_only = re.sub(
        r"\s+",
        " ",
        src_page.get_textbox(
            pymupdf.Rect(
                max(0.0, from_rect.x0 - 44.0),
                max(0.0, from_rect.y0 - 2.0),
                from_rect.x0 + 1.0,
                from_rect.y1 + 2.0,
            )
        ),
    ).strip()

    for pat, label_prefix in prefix_patterns:
        if re.search(pat, left_only, re.IGNORECASE):
            if label_prefix == "公式" and not raw_token.startswith("("):
                return f"公式 ({raw_token})"
            return f"{label_prefix} {raw_token}"

    if raw_token.startswith("(") and raw_token.endswith(")"):
        return f"公式 {raw_token}"
    if f"({raw_token})" in line_ctx:
        return f"公式 ({raw_token})"
    if re.fullmatch(r"\d+(\.\d+)+", raw_token) and f"({raw_token})" in target_preview:
        return f"公式 ({raw_token})"

    return f"引用 {raw_token}"


def _build_toc_tree(doc: pymupdf.Document) -> list[TocNode]:
    raw_toc = doc.get_toc(simple=False)
    roots: list[TocNode] = []
    stack: list[TocNode] = []
    total_pages = max(1, doc.page_count)

    for entry in raw_toc:
        if len(entry) < 3:
            continue
        lvl = max(1, int(entry[0]))
        title = str(entry[1]).strip() or "未命名章节"
        page_1b = max(1, min(total_pages, int(entry[2])))
        dest = entry[3] if len(entry) >= 4 and isinstance(entry[3], dict) else {}

        target_rect = doc[page_1b - 1].rect
        _, ty = _dest_point_top_left(dest, target_rect)
        dest_y = _clamp01(ty / max(1.0, float(target_rect.height)))

        node = TocNode(title=title, level=lvl, page=page_1b, dest_y=dest_y, children=[])

        while stack and stack[-1].level >= lvl:
            stack.pop()

        if not stack:
            roots.append(node)
        else:
            stack[-1].children.append(node)
        stack.append(node)

    return roots


class PdfEngineService:
    def __init__(self, settings: Settings, cache_store: LocalCacheStore) -> None:
        self.settings = settings
        self.cache = cache_store

    def list_pdfs(self) -> list[PdfListItem]:
        results: list[PdfListItem] = []

        def _scan(folder: Path, prefix: str, source: str) -> None:
            if not folder.is_dir():
                return
            candidates: list[tuple[float, int, Path]] = []
            for p in folder.rglob("*"):
                if not p.is_file() or p.suffix.lower() != ".pdf":
                    continue
                try:
                    st = p.stat()
                except OSError:
                    continue
                candidates.append((st.st_mtime, st.st_size, p))

            candidates.sort(key=lambda item: item[0], reverse=True)
            for mtime, size_bytes, p in candidates:
                rel_sub = p.relative_to(folder).as_posix()
                results.append(
                    PdfListItem(
                        pdf=f"{prefix}/{rel_sub}",
                        source=source,  # type: ignore[arg-type]
                        name=p.name,
                        size_mb=round(size_bytes / (1024 * 1024), 2),
                        mtime=round(mtime, 2),
                    )
                )

        _scan(self.settings.assets_dir, "assets", "assets")
        _scan(self.settings.samples_dir, "samples", "samples")
        return results

    def _ensure_parsed(
        self, pdf_path: Path, canonical_rel: str
    ) -> tuple[PdfMetaResponse, list[InternalLinkItem]]:
        pdf_hash = compute_pdf_hash(pdf_path)
        cached_meta = self.cache.read_json(pdf_hash, "meta")
        cached_links = self.cache.read_json(pdf_hash, "links")

        if (
            cached_meta
            and cached_links
            and cached_meta.get("schema_version") == CACHE_SCHEMA_VERSION
            and cached_links.get("schema_version") == CACHE_SCHEMA_VERSION
        ):
            meta_obj = PdfMetaResponse.model_validate(cached_meta["data"])
            meta_obj.pdf = canonical_rel
            links_list = [
                InternalLinkItem.model_validate(x) for x in cached_links["items"]
            ]
            return meta_obj, links_list

        with pymupdf.open(pdf_path) as doc:
            page_count = doc.page_count
            raw_title = (doc.metadata or {}).get("title") or ""
            clean_title = raw_title.strip() or pdf_path.stem

            page_sizes = [
                PageSizeItem(
                    page=i + 1,
                    width_pt=round(float(doc[i].rect.width), 2),
                    height_pt=round(float(doc[i].rect.height), 2),
                )
                for i in range(page_count)
            ]

            toc_tree = _build_toc_tree(doc)

            try:
                named_map = doc.resolve_names() or {}
            except Exception:
                named_map = {}

            layout_cache: dict[int, _TargetPageLayout] = {}

            def _get_layout(p_idx: int) -> _TargetPageLayout:
                if p_idx not in layout_cache:
                    layout_cache[p_idx] = _build_page_layout(doc[p_idx])
                return layout_cache[p_idx]

            all_links: list[InternalLinkItem] = []

            for src_idx in range(page_count):
                src_page = doc[src_idx]
                src_rect = src_page.rect
                sw = max(1.0, float(src_rect.width))
                sh = max(1.0, float(src_rect.height))

                raw_links = src_page.get_links()
                local_counter = 0

                for lk in raw_links:
                    kind = lk.get("kind")
                    if kind not in (pymupdf.LINK_GOTO, pymupdf.LINK_NAMED):
                        continue

                    from_rect: pymupdf.Rect | None = lk.get("from")
                    if from_rect is None or from_rect.width < 1.0 or from_rect.height < 1.0:
                        continue

                    tgt_idx = int(lk.get("page", -1))
                    dest_dict: dict[str, Any] = dict(lk)

                    if tgt_idx < 0 and kind == pymupdf.LINK_NAMED:
                        dest_name = lk.get("nameddest") or lk.get("name") or ""
                        resolved = named_map.get(dest_name)
                        if resolved and int(resolved.get("page", -1)) >= 0:
                            tgt_idx = int(resolved["page"])
                            to_tuple = resolved.get("to")
                            if to_tuple and len(to_tuple) >= 2:
                                dest_dict["to"] = pymupdf.Point(
                                    float(to_tuple[0]), float(to_tuple[1])
                                )

                    if tgt_idx < 0 or tgt_idx >= page_count:
                        continue

                    tgt_layout = _get_layout(tgt_idx)
                    tgt_page_rect = doc[tgt_idx].rect
                    tx, ty = _dest_point_top_left(dest_dict, tgt_page_rect)

                    target_bbox, target_preview = _infer_target_slice(tgt_layout, ty)

                    source_bbox: NormalizedBBox = (
                        _clamp01((float(from_rect.x0) - float(src_rect.x0)) / sw),
                        _clamp01((float(from_rect.y0) - float(src_rect.y0)) / sh),
                        _clamp01((float(from_rect.x1) - float(src_rect.x0)) / sw),
                        _clamp01((float(from_rect.y1) - float(src_rect.y0)) / sh),
                    )
                    if source_bbox[2] <= source_bbox[0] or source_bbox[3] <= source_bbox[1]:
                        continue

                    hint_label = _build_hint_label(
                        src_page=src_page,
                        from_rect=from_rect,
                        target_page_1b=tgt_idx + 1,
                        target_preview=target_preview,
                    )

                    local_counter += 1
                    all_links.append(
                        InternalLinkItem(
                            link_id=f"p{src_idx + 1}-L{local_counter}",
                            source_page=src_idx + 1,
                            source_bbox=source_bbox,
                            target_page=tgt_idx + 1,
                            target_point=(
                                _clamp01(tx / tgt_layout.width),
                                _clamp01(ty / tgt_layout.height),
                            ),
                            target_bbox=target_bbox,
                            hint_label=hint_label,
                            target_preview=target_preview,
                        )
                    )

            meta_obj = PdfMetaResponse(
                pdf=canonical_rel,
                pdf_hash=pdf_hash,
                title=clean_title,
                page_count=page_count,
                total_internal_links=len(all_links),
                page_sizes=page_sizes,
                toc=toc_tree,
            )

        self.cache.write_json(
            pdf_hash,
            "meta",
            {
                "schema_version": CACHE_SCHEMA_VERSION,
                "data": meta_obj.model_dump(),
            },
        )
        self.cache.write_json(
            pdf_hash,
            "links",
            {
                "schema_version": CACHE_SCHEMA_VERSION,
                "items": [x.model_dump() for x in all_links],
            },
        )
        return meta_obj, all_links

    def get_meta(self, pdf_path: Path, canonical_rel: str) -> PdfMetaResponse:
        meta_obj, _ = self._ensure_parsed(pdf_path, canonical_rel)
        return meta_obj

    def get_links(
        self, pdf_path: Path, canonical_rel: str, page: int | None = None
    ) -> PdfLinksResponse:
        meta_obj, all_links = self._ensure_parsed(pdf_path, canonical_rel)
        if page is not None:
            filtered = [x for x in all_links if x.source_page == page]
        else:
            filtered = all_links
        return PdfLinksResponse(
            pdf=canonical_rel,
            pdf_hash=meta_obj.pdf_hash,
            page=page,
            total_count=len(filtered),
            links=filtered,
        )

    def render_slice_png(
        self,
        pdf_path: Path,
        page_1b: int,
        bbox: NormalizedBBox,
        dpi: int = 300,
    ) -> bytes:
        clamped_dpi = max(120, min(450, dpi))
        nx0, ny0, nx1, ny1 = (
            max(0.0, min(1.0, bbox[0])),
            max(0.0, min(1.0, bbox[1])),
            max(0.0, min(1.0, bbox[2])),
            max(0.0, min(1.0, bbox[3])),
        )
        if nx1 - nx0 < 0.01 or ny1 - ny0 < 0.01:
            raise ValueError("光学切片 bbox 尺寸过小或坐标顺序非法")

        norm_bbox: NormalizedBBox = (
            round(nx0, 4),
            round(ny0, 4),
            round(nx1, 4),
            round(ny1, 4),
        )
        pdf_hash = compute_pdf_hash(pdf_path)
        cached_png = self.cache.slice_png_path(
            pdf_hash=pdf_hash,
            page=page_1b,
            bbox=norm_bbox,
            dpi=clamped_dpi,
        )
        if cached_png.is_file():
            return cached_png.read_bytes()

        with pymupdf.open(pdf_path) as doc:
            if page_1b < 1 or page_1b > doc.page_count:
                raise ValueError(f"页码超出范围: {page_1b} (总页数 {doc.page_count})")
            page = doc[page_1b - 1]
            rect = page.rect
            clip = pymupdf.Rect(
                rect.x0 + norm_bbox[0] * rect.width,
                rect.y0 + norm_bbox[1] * rect.height,
                rect.x0 + norm_bbox[2] * rect.width,
                rect.y0 + norm_bbox[3] * rect.height,
            )
            pix = page.get_pixmap(dpi=clamped_dpi, clip=clip, alpha=False)
            png_bytes = pix.tobytes("png")

        self.cache.write_bytes_atomic(cached_png, png_bytes)
        return png_bytes

    def inspect_region(
        self,
        pdf_path: Path,
        canonical_rel: str,
        page_1b: int,
        bbox: NormalizedBBox,
    ) -> PdfRegionInfoResponse:
        """Extract text & suggest smart label/type for manually box-selected PDF region."""
        nx0, ny0, nx1, ny1 = (
            max(0.0, min(1.0, bbox[0])),
            max(0.0, min(1.0, bbox[1])),
            max(0.0, min(1.0, bbox[2])),
            max(0.0, min(1.0, bbox[3])),
        )
        if nx1 - nx0 < 0.01 or ny1 - ny0 < 0.01:
            raise ValueError("手动框选区域过小")

        norm_bbox: NormalizedBBox = (
            round(nx0, 4),
            round(ny0, 4),
            round(nx1, 4),
            round(ny1, 4),
        )
        with pymupdf.open(pdf_path) as doc:
            if page_1b < 1 or page_1b > doc.page_count:
                raise ValueError(f"页码超出范围: {page_1b}")
            page = doc[page_1b - 1]
            rect = page.rect
            clip = pymupdf.Rect(
                rect.x0 + norm_bbox[0] * rect.width,
                rect.y0 + norm_bbox[1] * rect.height,
                rect.x0 + norm_bbox[2] * rect.width,
                rect.y0 + norm_bbox[3] * rect.height,
            )
            raw_text = page.get_textbox(clip).strip()

        clean_single = re.sub(r"\s+", " ", raw_text).strip()
        is_scanned = len(clean_single) < 2

        if is_scanned:
            return PdfRegionInfoResponse(
                pdf=canonical_rel,
                page=page_1b,
                bbox=norm_bbox,
                extracted_text="",
                suggested_label=f"p.{page_1b} 框选切片",
                suggested_type="excerpt",
                is_scanned_or_empty_text=True,
            )

        # 智能识别定理 / 定义 / 插图 / 公式编号
        suggested_type = "excerpt"
        suggested_label = f"p.{page_1b} 框选摘录"

        head_match = re.match(
            r"^((?:定义|定理|引理|命题|推论|公理|例|Definition|Theorem|Lemma|Proposition|Corollary|Example)\s*[\dA-Za-z.\-]+)",
            clean_single,
            re.IGNORECASE,
        )
        fig_match = re.match(
            r"^((?:Figure|Fig\.?|图)\s*[\dA-Za-z.\-]+)",
            clean_single,
            re.IGNORECASE,
        )
        eq_tag_match = re.search(r"\((\d+(?:\.\d+)+|[A-Za-z]?\d+)\)\s*$", raw_text)

        if head_match:
            suggested_label = head_match.group(1).strip()
            low = suggested_label.lower()
            if "定义" in suggested_label or "def" in low:
                suggested_type = "definition"
            else:
                suggested_type = "theorem"
        elif fig_match:
            suggested_label = fig_match.group(1).strip()
            suggested_type = "figure"
        elif eq_tag_match:
            suggested_label = f"公式 ({eq_tag_match.group(1)})"
            suggested_type = "formula"
        elif any(sym in clean_single for sym in ("=", "≤", "≥", "∫", "∑", "∂", "∀", "∃")):
            suggested_type = "formula"
            suggested_label = f"p.{page_1b} 框选公式"
        else:
            snippet = clean_single[:16].rstrip("，。,:：;；")
            suggested_label = snippet if snippet else f"p.{page_1b} 框选摘录"

        return PdfRegionInfoResponse(
            pdf=canonical_rel,
            page=page_1b,
            bbox=norm_bbox,
            extracted_text=raw_text[:600],
            suggested_label=suggested_label,
            suggested_type=suggested_type,  # type: ignore[arg-type]
            is_scanned_or_empty_text=False,
        )
