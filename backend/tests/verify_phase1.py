r"""Phase 1 Automated Contract & Optical Slice Verification Script.

Usage:
    .\backend\.venv\Scripts\python.exe .\backend\tests\verify_phase1.py
"""
from __future__ import annotations

import json
import struct
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402
from tests.make_sample_pdf import generate_demo_math_pdf  # noqa: E402


def _read_png_dimensions(png_bytes: bytes) -> tuple[int, int]:
    assert png_bytes[:8] == b"\x89PNG\r\n\x1a\n", "响应不是合法的 PNG 二进制流"
    width, height = struct.unpack(">II", png_bytes[16:24])
    return width, height


def main() -> None:
    print("=" * 68)
    print(" Phase 1 API 契约与高清光学切片自动化验收脚本")
    print("=" * 68)

    demo_pdf_path = PROJECT_ROOT / "data" / "samples" / "demo-math-hyperref.pdf"
    generate_demo_math_pdf(demo_pdf_path)

    client = TestClient(app)

    # 1. /health
    r_health = client.get("/health")
    assert r_health.status_code == 200, r_health.text
    health_data = r_health.json()
    print("\n[1/5] GET /health =>")
    print(json.dumps(health_data, ensure_ascii=False, indent=2))
    assert health_data["status"] == "ok"
    assert str(PROJECT_ROOT / "data" / "cache") == health_data["cache_dir"]

    # 2. /api/v1/pdf/list
    r_list = client.get("/api/v1/pdf/list")
    assert r_list.status_code == 200, r_list.text
    items = r_list.json()["items"]
    print(f"\n[2/5] GET /api/v1/pdf/list => 发现 {len(items)} 本教材:")
    for item in items:
        print(f"  - {item['pdf']} ({item['size_mb']} MB, source={item['source']})")
    assert any(x["pdf"] == "samples/demo-math-hyperref.pdf" for x in items)

    # 优先用真实 LaTeX 教材 + 合成回归教材双重校验
    test_targets = ["samples/demo-math-hyperref.pdf"]
    for item in items:
        if item["pdf"] != "samples/demo-math-hyperref.pdf":
            test_targets.append(item["pdf"])
            break

    for target_pdf in test_targets:
        print(f"\n{'-' * 68}")
        print(f" 正在深度校验教材: {target_pdf}")
        print(f"{'-' * 68}")

        # 3. /api/v1/pdf/meta
        r_meta = client.get("/api/v1/pdf/meta", params={"pdf": target_pdf})
        assert r_meta.status_code == 200, r_meta.text
        meta = r_meta.json()
        print(
            f"[3/5] GET /api/v1/pdf/meta => title={meta['title']!r}, "
            f"pages={meta['page_count']}, top_toc_nodes={len(meta['toc'])}, "
            f"total_internal_links={meta['total_internal_links']}"
        )
        assert meta["page_count"] >= 1
        assert len(meta["toc"]) >= 1

        # 4. /api/v1/pdf/links
        r_links = client.get("/api/v1/pdf/links", params={"pdf": target_pdf})
        assert r_links.status_code == 200, r_links.text
        links_data = r_links.json()
        links = links_data["links"]
        assert len(links) > 0, f"{target_pdf} 未提取到内部 hyperref 链接"

        sample_link = next(
            (lk for lk in links if lk["source_page"] >= 3 and lk["source_page"] != lk["target_page"]),
            links[0],
        )
        print("[4/5] GET /api/v1/pdf/links 抽样热区映射 =>")
        print(json.dumps(sample_link, ensure_ascii=False, indent=2))

        # 5. /api/v1/pdf/slice (300 DPI PNG)
        bbox_param = ",".join(f"{v:.4f}" for v in sample_link["target_bbox"])
        r_slice = client.get(
            "/api/v1/pdf/slice",
            params={
                "pdf": target_pdf,
                "page": sample_link["target_page"],
                "bbox": bbox_param,
                "dpi": 300,
            },
        )
        assert r_slice.status_code == 200, r_slice.text
        assert r_slice.headers["content-type"] == "image/png"
        w_px, h_px = _read_png_dimensions(r_slice.content)
        print(
            f"[5/5] GET /api/v1/pdf/slice (page={sample_link['target_page']}, bbox={bbox_param}) => "
            f"PNG OK! 像素尺寸={w_px}x{h_px} px, 大小={len(r_slice.content) // 1024} KB"
        )
        assert w_px >= 600 and h_px >= 150, f"切片分辨率异常偏低: {w_px}x{h_px}"

        # Range 请求测试 (/api/v1/pdf/raw)
        r_raw = client.get(
            "/api/v1/pdf/raw",
            params={"pdf": target_pdf},
            headers={"Range": "bytes=0-1023"},
        )
        assert r_raw.status_code in (200, 206)
        assert r_raw.content.startswith(b"%PDF-")

    print("\n" + "=" * 68)
    print(" ALL PHASE 1 CHECKS PASSED! 后端 API、hyperref 解析与 300DPI 光学切片全部通过验收。")
    print("=" * 68)


if __name__ == "__main__":
    main()
