r"""Phase 4 Automated Box-Select, Cross-Book Dependencies, Reading Sessions, Graph & OCR/AI Hooks Verification.

Usage:
    .\backend\.venv\Scripts\python.exe .\backend\tests\verify_phase4.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import pymupdf  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402
from tests.make_sample_pdf import generate_demo_math_pdf  # noqa: E402


def _make_scanned_no_hyperref_pdf(out_path: Path) -> Path:
    """Create a pure raster-image scanned math page (no text layer, no hyperref) for box-select test."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_vec = pymupdf.open()
    p = tmp_vec.new_page(width=595, height=842)
    p.insert_text((70, 120), "Scanned Math Textbook (No Text Layer, No hyperref)", fontsize=15)
    p.draw_rect(pymupdf.Rect(65, 220, 530, 320), color=(0.1, 0.1, 0.1), width=1.2)
    p.insert_text((95, 265), "Lemma S.1:  integral_0^infty e^{-x^2} dx = sqrt(pi) / 2", fontsize=13)
    pix = p.get_pixmap(dpi=150, alpha=False)
    png_bytes = pix.tobytes("png")
    tmp_vec.close()

    scanned_doc = pymupdf.open()
    sp = scanned_doc.new_page(width=595, height=842)
    sp.insert_image(sp.rect, stream=png_bytes)
    scanned_doc.save(out_path)
    scanned_doc.close()
    return out_path


def main() -> None:
    print("=" * 74)
    print(" Phase 4 手动框选、跨书依赖引用、会话恢复、依赖图谱与扩展点验收脚本")
    print("=" * 74)

    demo_pdf_path = PROJECT_ROOT / "data" / "samples" / "demo-math-hyperref.pdf"
    scanned_pdf_path = PROJECT_ROOT / "data" / "samples" / "demo-scanned-math.pdf"
    generate_demo_math_pdf(demo_pdf_path)
    _make_scanned_no_hyperref_pdf(scanned_pdf_path)

    book_a = "samples/demo-math-hyperref.pdf"
    book_b = "samples/demo-scanned-math.pdf"

    client = TestClient(app)

    # 1. 手动框选区域智能识别（文字版 PDF vs 纯图像扫描版 PDF）
    r_vec_box = client.get(
        "/api/v1/pdf/region-info",
        params={"pdf": book_a, "page": 1, "bbox": "0.0800,0.2300,0.9100,0.3700"},
    )
    assert r_vec_box.status_code == 200, r_vec_box.text
    vec_info = r_vec_box.json()
    assert vec_info["is_scanned_or_empty_text"] is False
    assert vec_info["suggested_type"] == "definition"

    r_scan_box = client.get(
        "/api/v1/pdf/region-info",
        params={"pdf": book_b, "page": 1, "bbox": "0.0900,0.2400,0.9100,0.4000"},
    )
    assert r_scan_box.status_code == 200, r_scan_box.text
    scan_info = r_scan_box.json()
    assert scan_info["is_scanned_or_empty_text"] is True

    r_scan_slice = client.get(
        "/api/v1/pdf/slice",
        params={"pdf": book_b, "page": 1, "bbox": "0.0900,0.2400,0.9100,0.4000", "dpi": 300},
    )
    assert r_scan_slice.status_code == 200 and r_scan_slice.headers["content-type"] == "image/png"
    print(
        f"\n[1/5] 手动框选建卡识别校验通过:\n"
        f"  - 文字版框选 => label={vec_info['suggested_label']!r}, type={vec_info['suggested_type']}\n"
        f"  - 扫描版框选 => label={scan_info['suggested_label']!r}, is_scanned={scan_info['is_scanned_or_empty_text']}, 300DPI 切片={len(r_scan_slice.content)//1024}KB"
    )

    # 2. 跨教材依赖引用 (Book B 扫描版框选对象 依赖 Book A 的 Definition 2.1)
    r_def_a = client.post(
        "/api/v1/objects/promote",
        json={
            "pdf": book_a,
            "type": "definition",
            "label": "定义 2.1 (内积空间)",
            "page": 1,
            "bbox": [0.0824, 0.2320, 0.9100, 0.3680],
            "note_md": "实线性空间上的内积诱导范数定义为 $\\|u\\| = \\sqrt{\\langle u, u \\rangle}$。",
        },
    )
    assert r_def_a.status_code == 200, r_def_a.text
    def_a_id = r_def_a.json()["block_id"]

    # 在 Book B 视角下检索跨教材对象，必须能搜到 Book A 的定义 2.1
    r_cross_search = client.get(
        "/api/v1/objects/search/all",
        params={"q": "内积", "exclude_pdf": book_b},
    )
    assert r_cross_search.status_code == 200, r_cross_search.text
    cross_items = r_cross_search.json()["objects"]
    assert any(x["block_id"] == def_a_id for x in cross_items), "跨书检索未能找到 Book A 的已转正对象"

    # 将 Book B 的手动框选引理转正，并挂载跨书依赖 -> Book A 的 def_a_id
    r_lemma_b = client.post(
        "/api/v1/objects/promote",
        json={
            "pdf": book_b,
            "type": "theorem",
            "label": "引理 S.1 (高斯积分)",
            "page": 1,
            "bbox": [0.0900, 0.2400, 0.9100, 0.4000],
            "deps": [def_a_id],
            "note_md": "扫描版手动框选引理：$\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$",
        },
    )
    assert r_lemma_b.status_code == 200, r_lemma_b.text
    lemma_b_id = r_lemma_b.json()["block_id"]

    r_list_b = client.get("/api/v1/objects", params={"pdf": book_b})
    assert r_list_b.status_code == 200
    ext_deps = r_list_b.json()["external_dep_objects"]
    assert any(x["block_id"] == def_a_id for x in ext_deps), "未自动水合跨书前置依赖对象"
    print(
        f"\n[2/5] 跨书依赖引用校验通过:\n"
        f"  - 《{book_b}》引理 S.1 ({lemma_b_id}) -> 跨书依赖《{book_a}》定义 2.1 ({def_a_id})\n"
        f"  - external_dep_objects 自动水合数量: {len(ext_deps)}"
    )

    # 3. 公式/定理拓扑依赖图谱 (含跨书节点与分层深度)
    r_graph = client.get("/api/v1/graph", params={"pdf": book_b, "include_cross_book": True})
    assert r_graph.status_code == 200, r_graph.text
    graph_data = r_graph.json()
    node_map = {n["id"]: n for n in graph_data["nodes"]}
    assert def_a_id in node_map and lemma_b_id in node_map
    assert node_map[def_a_id]["is_external"] is True
    assert node_map[def_a_id]["layer"] < node_map[lemma_b_id]["layer"]
    assert any(e["source"] == def_a_id and e["target"] == lemma_b_id for e in graph_data["edges"])
    print(
        f"\n[3/5] 公式依赖图谱 DAG 校验通过:\n"
        f"  - 节点数={len(graph_data['nodes'])}, 有向边数={len(graph_data['edges'])}\n"
        f"  - 拓扑层级: 跨书前置『{node_map[def_a_id]['label']}』(layer={node_map[def_a_id]['layer']}) -> 『{node_map[lemma_b_id]['label']}』(layer={node_map[lemma_b_id]['layer']})"
    )

    # 4. 阅读会话保存、读取与清理闭环
    r_save_sess = client.post(
        "/api/v1/sessions",
        json={
            "name": "Phase4 跨书推导验收现场",
            "pdf": book_b,
            "main_page": 1,
            "scroll_top": 128.5,
            "zoom": 1.35,
            "jump_stack": [
                {
                    "nodeId": "anchor-1",
                    "title": "框选点 p.1",
                    "originPage": 1,
                    "originScrollTop": 128.5,
                    "timestamp": 1797777000,
                }
            ],
            "cards": [
                {
                    "cardId": "card-1",
                    "pdf": book_b,
                    "objType": "theorem",
                    "label": "引理 S.1 (高斯积分)",
                    "targetPage": 1,
                    "bbox": [0.09, 0.24, 0.91, 0.40],
                    "pinned": True,
                    "collapsed": False,
                    "blockId": lemma_b_id,
                    "deps": [def_a_id],
                    "noteMd": "测试会话卡片",
                }
            ],
        },
    )
    assert r_save_sess.status_code == 200, r_save_sess.text
    saved_sess = r_save_sess.json()
    sid = saved_sess["session_id"]

    r_list_sess = client.get("/api/v1/sessions", params={"pdf": book_b})
    assert r_list_sess.status_code == 200
    assert any(s["session_id"] == sid for s in r_list_sess.json()["sessions"])

    r_del_sess = client.delete(f"/api/v1/sessions/{sid}")
    assert r_del_sess.status_code == 200 and r_del_sess.json()["deleted"] is True
    print(f"\n[4/5] 阅读会话保存/恢复/清理校验通过 (session_id={sid})")

    # 5. 本地 OCR 与 AI 推导扩展点校验
    r_prov = client.get("/api/v1/extensions/providers")
    assert r_prov.status_code == 200
    r_ocr_vec = client.post(
        "/api/v1/extensions/ocr-slice",
        json={"pdf": book_a, "page": 2, "bbox": [0.0824, 0.2846, 0.9100, 0.4101]},
    )
    assert r_ocr_vec.status_code == 200
    r_ocr_scan = client.post(
        "/api/v1/extensions/ocr-slice",
        json={"pdf": book_b, "page": 1, "bbox": [0.0900, 0.2400, 0.9100, 0.4000]},
    )
    assert r_ocr_scan.status_code == 200 and r_ocr_scan.json()["is_scanned_region"] is True

    r_assist = client.post(
        "/api/v1/extensions/assist-derivation",
        json={
            "pdf": book_b,
            "page": 1,
            "bbox": [0.0900, 0.2400, 0.9100, 0.4000],
            "label": "引理 S.1 (高斯积分)",
            "upstream_context": [
                {"label": "定义 2.1 (内积空间)", "pdf": book_a, "note_md": "内积诱导范数"}
            ],
        },
    )
    assert r_assist.status_code == 200
    assert "定义 2.1 (内积空间)" in r_assist.json()["markdown_suggestion"]
    print(
        f"\n[5/5] 本地 OCR & 推导辅助扩展点校验通过:\n"
        f"  - 当前激活扩展: OCR={r_prov.json()['ocr_provider']}, LLM={r_prov.json()['llm_provider']}\n"
        f"  - 矢量公式提取与跨书推导骨架生成均正常返回 Markdown/KaTeX"
    )

    print("\n" + "=" * 74)
    print(" ALL PHASE 4 CHECKS PASSED! 四阶段全部核心能力与扩展点均已闭环验收通过。")
    print("=" * 74)


if __name__ == "__main__":
    main()
