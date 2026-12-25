from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from fastapi import HTTPException
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    siyuan_data_dir: Path = Path.home() / "SiYuan" / "data"
    siyuan_api_url: str = "http://127.0.0.1:6806"
    siyuan_api_token: str = ""
    siyuan_index_notebook_id: str = ""
    siyuan_index_folder: str = "/教材工作台"
    backend_host: str = "127.0.0.1"
    backend_port: int = 8765

    # v0.5.0: 思源 SQL 批量查询默认安全上限（可通过 .env 覆盖，触及上限时返回显式截断提示）
    siyuan_object_list_limit: int = 2000
    siyuan_global_search_limit: int = 500
    siyuan_dependents_limit: int = 200
    siyuan_backlinks_limit: int = 100

    # Phase 4 可选本地 OCR / AI 推导扩展点配置（默认使用内置零依赖启发式实现）
    ext_ocr_provider: str = "pymupdf_heuristic"
    ext_ocr_endpoint: str = "http://127.0.0.1:8502/predict"
    ext_llm_provider: str = "template_heuristic"
    ext_llm_base_url: str = "http://127.0.0.1:11434/v1"
    ext_llm_model: str = "qwen2.5-math:7b"
    ext_llm_api_key: str = ""

    model_config = SettingsConfigDict(
        env_file=str(PROJECT_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def project_root(self) -> Path:
        return PROJECT_ROOT

    @property
    def data_dir(self) -> Path:
        path = PROJECT_ROOT / "data"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def cache_dir(self) -> Path:
        path = self.data_dir / "cache"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def samples_dir(self) -> Path:
        path = self.data_dir / "samples"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def sessions_dir(self) -> Path:
        path = self.data_dir / "sessions"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def assets_dir(self) -> Path:
        return self.siyuan_data_dir / "assets"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


def resolve_safe_pdf_path(
    pdf_rel: str, settings: Settings | None = None
) -> tuple[Path, str, Literal["assets", "samples"]]:
    """Resolve `assets/...` or `samples/...` safely without path traversal."""
    cfg = settings or get_settings()
    cleaned = pdf_rel.strip().replace("\\", "/").lstrip("/")
    if not cleaned or ".." in cleaned.split("/"):
        raise HTTPException(status_code=400, detail=f"非法 PDF 相对路径: {pdf_rel}")

    if cleaned.startswith("samples/"):
        sub_path = cleaned[len("samples/") :]
        base_root = cfg.samples_dir.resolve()
        candidate = (base_root / sub_path).resolve()
        source: Literal["assets", "samples"] = "samples"
        canonical = f"samples/{sub_path}"
    elif cleaned.startswith("assets/"):
        sub_path = cleaned[len("assets/") :]
        base_root = cfg.assets_dir.resolve()
        candidate = (base_root / sub_path).resolve()
        source = "assets"
        canonical = f"assets/{sub_path}"
    else:
        raise HTTPException(
            status_code=400,
            detail=f"仅支持访问 assets/ 或 samples/ 目录下的 PDF: {pdf_rel}",
        )

    if not candidate.is_relative_to(base_root):
        raise HTTPException(status_code=403, detail="越权路径访问已被拒绝")
    if not candidate.is_file() or candidate.suffix.lower() != ".pdf":
        raise HTTPException(status_code=404, detail=f"未找到目标 PDF 文件: {canonical}")

    return candidate, canonical, source
