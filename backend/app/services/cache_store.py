from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any


def compute_pdf_hash(pdf_path: Path) -> str:
    """Fast deterministic content fingerprint (head 64KB + tail 64KB + file size)."""
    stat = pdf_path.stat()
    file_size = stat.st_size
    hasher = hashlib.sha256()
    hasher.update(f"size:{file_size}:".encode("utf-8"))

    chunk_size = 65536
    with pdf_path.open("rb") as fp:
        head = fp.read(chunk_size)
        hasher.update(head)
        if file_size > chunk_size:
            fp.seek(max(0, file_size - chunk_size))
            tail = fp.read(chunk_size)
            hasher.update(tail)

    return hasher.hexdigest()[:16]


class LocalCacheStore:
    """Strictly stores all parsed JSON & PNG slice caches under D:\\...\\data\\cache."""

    def __init__(self, cache_root: Path) -> None:
        self.cache_root = cache_root
        self.cache_root.mkdir(parents=True, exist_ok=True)

    def book_dir(self, pdf_hash: str) -> Path:
        folder = self.cache_root / pdf_hash
        folder.mkdir(parents=True, exist_ok=True)
        return folder

    def read_json(self, pdf_hash: str, name: str) -> dict[str, Any] | None:
        target = self.book_dir(pdf_hash) / f"{name}.json"
        if not target.is_file():
            return None
        try:
            return json.loads(target.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None

    def write_json(self, pdf_hash: str, name: str, payload: dict[str, Any]) -> Path:
        folder = self.book_dir(pdf_hash)
        target = folder / f"{name}.json"
        tmp = folder / f".{name}.{os.getpid()}.tmp"
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(target)
        return target

    def slice_png_path(
        self,
        pdf_hash: str,
        page: int,
        bbox: tuple[float, float, float, float],
        dpi: int,
    ) -> Path:
        slices_dir = self.book_dir(pdf_hash) / "slices"
        slices_dir.mkdir(parents=True, exist_ok=True)
        bbox_key = "_".join(f"{v:.4f}" for v in bbox)
        key = hashlib.md5(f"p{page}_{bbox_key}_dpi{dpi}".encode("utf-8")).hexdigest()[:16]
        return slices_dir / f"p{page}_{key}.png"

    def write_bytes_atomic(self, target: Path, data: bytes) -> Path:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.parent / f".{target.name}.{os.getpid()}.tmp"
        tmp.write_bytes(data)
        tmp.replace(target)
        return target
