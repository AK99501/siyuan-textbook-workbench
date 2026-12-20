from __future__ import annotations

import base64
import re
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, Field

from app.config import Settings
from app.models.pdf_schemas import NormalizedBBox
from app.services.pdf_engine import PdfEngineService


class ExtensionProviderStatus(BaseModel):
    ocr_provider: str
    ocr_endpoint: str
    ocr_external_ready: bool
    llm_provider: str
    llm_base_url: str
    llm_model: str
    llm_external_ready: bool
    extension_guide: str


class OcrSliceRequest(BaseModel):
    pdf: str
    page: int = Field(..., ge=1)
    bbox: NormalizedBBox


class OcrSliceResponse(BaseModel):
    provider_used: str
    is_scanned_region: bool
    raw_text: str
    latex_or_markdown: str
    hint: str = ""


class UpstreamContextSnippet(BaseModel):
    label: str
    pdf: str = ""
    note_md: str = ""


class AssistDerivationRequest(BaseModel):
    pdf: str
    page: int = Field(..., ge=1)
    bbox: NormalizedBBox
    label: str
    note_md: str = ""
    upstream_context: list[UpstreamContextSnippet] = Field(default_factory=list)
    mode: Literal["outline", "explain", "verify"] = "outline"


class AssistDerivationResponse(BaseModel):
    provider_used: str
    markdown_suggestion: str


def _normalize_unicode_math_to_latex(raw_text: str) -> str:
    """Lightweight heuristic conversion of common PDF Unicode math glyphs to Markdown/KaTeX."""
    replacements = {
        "≤": r"\le ",
        "≥": r"\ge ",
        "≠": r"\ne ",
        "≈": r"\approx ",
        "∞": r"\infty ",
        "∂": r"\partial ",
        "∇": r"\nabla ",
        "∫": r"\int ",
        "∑": r"\sum ",
        "∏": r"\prod ",
        "√": r"\sqrt{}",
        "∈": r"\in ",
        "∀": r"\forall ",
        "∃": r"\exists ",
        "→": r"\to ",
        "⇒": r"\Rightarrow ",
        "⇔": r"\Leftrightarrow ",
        "α": r"\alpha ",
        "β": r"\beta ",
        "γ": r"\gamma ",
        "ω": r"\omega ",
        "Ω": r"\Omega ",
        "ħ": r"\hbar ",
    }
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in raw_text.splitlines() if ln.strip()]
    converted_lines: list[str] = []
    for ln in lines:
        has_math = any(ch in ln for ch in replacements) or "=" in ln
        out = ln
        for k, v in replacements.items():
            out = out.replace(k, v)
        if has_math and len(out) < 85 and not any("\u4e00" <= c <= "\u9fff" for c in out):
            converted_lines.append(f"$$\n{out}\n$$")
        else:
            converted_lines.append(out)
    return "\n".join(converted_lines)


class AiOcrExtensionService:
    """Pluggable Extension Point for Local Formula OCR (Pix2Tex/MinerU) & Local LLM Derivation (Ollama)."""

    def __init__(self, settings: Settings, pdf_engine: PdfEngineService) -> None:
        self.settings = settings
        self.pdf_engine = pdf_engine

    def get_provider_status(self) -> ExtensionProviderStatus:
        ocr_ready = False
        if self.settings.ext_ocr_provider == "pix2tex_http":
            try:
                with httpx.Client(trust_env=False, timeout=1.0) as client:
                    r = client.get(self.settings.ext_ocr_endpoint.rsplit("/", 1)[0])
                    ocr_ready = r.status_code < 500
            except Exception:
                ocr_ready = False

        llm_ready = False
        if self.settings.ext_llm_provider == "openai_compatible":
            try:
                with httpx.Client(trust_env=False, timeout=1.0) as client:
                    r = client.get(f"{self.settings.ext_llm_base_url.rstrip('/')}/models")
                    llm_ready = r.status_code == 200
            except Exception:
                llm_ready = False

        return ExtensionProviderStatus(
            ocr_provider=self.settings.ext_ocr_provider,
            ocr_endpoint=self.settings.ext_ocr_endpoint,
            ocr_external_ready=ocr_ready,
            llm_provider=self.settings.ext_llm_provider,
            llm_base_url=self.settings.ext_llm_base_url,
            llm_model=self.settings.ext_llm_model,
            llm_external_ready=llm_ready,
            extension_guide=(
                "可在 .env 中设置 EXT_OCR_PROVIDER=pix2tex_http 接入本地 Pix2Tex/RapidLaTeXOCR，"
                "或设置 EXT_LLM_PROVIDER=openai_compatible 接入本地 Ollama (如 qwen2.5-math) 自动推导。"
            ),
        )

    def run_ocr_on_slice(
        self, pdf_path: Path, canonical_rel: str, page_1b: int, bbox: NormalizedBBox
    ) -> OcrSliceResponse:
        region = self.pdf_engine.inspect_region(pdf_path, canonical_rel, page_1b, bbox)

        # 1. 若用户已配置外部本地 Pix2Tex HTTP OCR 服务，优先发送 300DPI PNG 切片调用
        if self.settings.ext_ocr_provider == "pix2tex_http":
            try:
                png_bytes = self.pdf_engine.render_slice_png(pdf_path, page_1b, bbox, dpi=300)
                b64_img = base64.b64encode(png_bytes).decode("ascii")
                with httpx.Client(trust_env=False, timeout=12.0) as client:
                    resp = client.post(
                        self.settings.ext_ocr_endpoint,
                        json={"image_base64": b64_img},
                    )
                if resp.status_code == 200:
                    latex = str(resp.json().get("latex") or resp.text).strip()
                    return OcrSliceResponse(
                        provider_used="pix2tex_http",
                        is_scanned_region=region.is_scanned_or_empty_text,
                        raw_text=region.extracted_text,
                        latex_or_markdown=f"$$\n{latex}\n$$",
                    )
            except Exception as exc:
                fallback_hint = f"外部 Pix2Tex 服务未响应 ({exc})，已自动回退至内置矢量解析。"
            else:
                fallback_hint = ""
        else:
            fallback_hint = ""

        # 2. 内置零依赖 PyMuPDF 矢量文本 + 数学符号启发式转换
        if region.is_scanned_or_empty_text:
            return OcrSliceResponse(
                provider_used="pymupdf_heuristic",
                is_scanned_region=True,
                raw_text="",
                latex_or_markdown=(
                    f"**[{region.suggested_label}]**（扫描版/纯图像区域）\n"
                    "$$\n% 在此补充扫描公式 LaTeX，或在 .env 启用 EXT_OCR_PROVIDER=pix2tex_http\n$$"
                ),
                hint=fallback_hint or "检测到无内嵌文字层（扫描页或纯矢量图），已生成公式笔记占位框。",
            )

        md_converted = _normalize_unicode_math_to_latex(region.extracted_text)
        return OcrSliceResponse(
            provider_used="pymupdf_heuristic",
            is_scanned_region=False,
            raw_text=region.extracted_text,
            latex_or_markdown=f"> 原文摘录：{md_converted}",
            hint=fallback_hint or "已从 PDF 矢量文字层提取并转换常见数学符号。",
        )

    def assist_derivation(
        self, pdf_path: Path, canonical_rel: str, req: AssistDerivationRequest
    ) -> AssistDerivationResponse:
        region = self.pdf_engine.inspect_region(
            pdf_path, canonical_rel, req.page, req.bbox
        )

        # 1. 若用户已启用本地 Ollama / OpenAI-compatible 数学模型服务，则调用真实本地模型
        if self.settings.ext_llm_provider == "openai_compatible":
            try:
                deps_desc = "\n".join(
                    f"- [{u.label}] ({u.pdf}): {u.note_md or '无附加笔记'}"
                    for u in req.upstream_context
                )
                prompt = (
                    f"你是一位严谨的数理教材助教。请针对以下教材切片对象【{req.label}】(第{req.page}页) "
                    f"梳理关键推导步骤与适用条件，使用简洁中文与 $...$ / $$...$$ KaTeX 公式输出：\n"
                    f"【切片提取文本】：{region.extracted_text or '（扫描图像区域）'}\n"
                    f"【前置依赖对象】：\n{deps_desc or '（尚未挂载前置依赖）'}\n"
                    f"【读者当前草稿】：{req.note_md or '（空）'}"
                )
                headers = {"Content-Type": "application/json"}
                if self.settings.ext_llm_api_key.strip():
                    headers["Authorization"] = f"Bearer {self.settings.ext_llm_api_key.strip()}"
                with httpx.Client(trust_env=False, timeout=25.0) as client:
                    resp = client.post(
                        f"{self.settings.ext_llm_base_url.rstrip('/')}/chat/completions",
                        headers=headers,
                        json={
                            "model": self.settings.ext_llm_model,
                            "messages": [{"role": "user", "content": prompt}],
                            "temperature": 0.2,
                        },
                    )
                if resp.status_code == 200:
                    ans = resp.json()["choices"][0]["message"]["content"].strip()
                    return AssistDerivationResponse(
                        provider_used=f"openai_compatible ({self.settings.ext_llm_model})",
                        markdown_suggestion=ans,
                    )
            except Exception:
                pass

        # 2. 内置零外部依赖的结构化数学推导检查清单生成器（结合当前切片与跨书前置依赖链）
        dep_lines = [
            f"- 依赖前提 **{u.label}**{f' (`{Path(u.pdf).stem}`)' if u.pdf and u.pdf != canonical_rel else ''}"
            + (f"：{u.note_md.splitlines()[0][:60]}" if u.note_md.strip() else "")
            for u in req.upstream_context
        ]
        excerpt_line = (
            re.sub(r"\s+", " ", region.extracted_text).strip()[:110]
            if not region.is_scanned_or_empty_text
            else "（扫描图切片，详见上方 300 DPI 光学切片）"
        )

        parts = [
            f"### {req.label} 推导与核验笔记",
            f"- **教材定位**：`{Path(canonical_rel).name}` 第 `{req.page}` 页 | 摘要：{excerpt_line}",
        ]
        if dep_lines:
            parts.append("- **调用前置条件**：\n  " + "\n  ".join(dep_lines))
        else:
            parts.append("- **调用前置条件**：（可在上方「+ 关联前置」挂载本步用到的定义或跨书定理）")

        parts.extend(
            [
                "- **关键变形 / 等价条件**：",
                "$$",
                r"% 在此补充中间恒等变形或不等式放缩关键步",
                "$$",
                "- **易错边界检查**：（如定义域、收敛性、取等条件、维数假设）",
            ]
        )
        return AssistDerivationResponse(
            provider_used="template_heuristic",
            markdown_suggestion="\n".join(parts),
        )
