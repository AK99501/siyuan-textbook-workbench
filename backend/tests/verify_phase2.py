r"""Phase 2 Automated SiYuan Persistence, custom-tb-* & KaTeX Note Verification.

Usage:
    .\backend\.venv\Scripts\python.exe .\backend\tests\verify_phase2.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402
from tests.make_sample_pdf import generate_demo_math_pdf  # noqa: E402


def main() -> None:
    print("=" * 70)
    print(" Phase 2 思源持久化底座、custom-tb-* 属性与双向笔记验收脚本")
    print("=" * 70)

    demo_pdf_path = PROJECT_ROOT / "data" / "samples" / "demo-math-hyperref.pdf"
    generate_demo_math_pdf(demo_pdf_path)
    target_pdf = "samples/demo-math-hyperref.pdf"

    client = TestClient(app)

    # 1. 探测思源连通性
    r_status = client.get("/api/v1/siyuan/status")
    assert r_status.status_code == 200, r_status.text
    sy_status = r_status.json()
    print("\n[1/5] GET /api/v1/siyuan/status =>")
    print(json.dumps(sy_status, ensure_ascii=False, indent=2))
    assert sy_status["connected"] is True, "思源桌面端未连接，请先打开思源桌面端"
    assert sy_status["auth_ok"] is True, f"思源鉴权失败: {sy_status.get('error')}"

    # 2. 验证自动解析 PDF 元数据与链接不会批量写入污染思源
    r_before = client.get("/api/v1/objects", params={"pdf": target_pdf})
    assert r_before.status_code == 200, r_before.text
    before_count = len(r_before.json()["objects"])
    client.get("/api/v1/pdf/meta", params={"pdf": target_pdf})
    client.get("/api/v1/pdf/links", params={"pdf": target_pdf})
    r_after_parse = client.get("/api/v1/objects", params={"pdf": target_pdf})
    assert len(r_after_parse.json()["objects"]) == before_count, "违反零污染原则：解析 PDF 时发生了非预期写入！"
    print(f"\n[2/5] 零污染校验通过：解析 meta/links 后思源块数量保持不变 (count={before_count})")

    # 3. 按需转正前置对象：Definition 2.1
    def_payload = {
        "pdf": target_pdf,
        "type": "definition",
        "label": "定义 2.1 (内积空间)",
        "page": 1,
        "bbox": [0.0824, 0.2320, 0.9100, 0.3680],
        "deps": [],
        "note_md": "实线性空间上的内积诱导范数定义为 $\\|u\\| = \\sqrt{\\langle u, u \\rangle}$。",
    }
    r_def = client.post("/api/v1/objects/promote", json=def_payload)
    assert r_def.status_code == 200, r_def.text
    def_obj = r_def.json()
    def_id = def_obj["block_id"]
    print("\n[3/5] POST /api/v1/objects/promote (定义 2.1) =>")
    print(json.dumps(def_obj, ensure_ascii=False, indent=2))

    assert def_obj["siyuan_uri"] == f"siyuan://blocks/{def_id}"
    assert def_obj["attrs"]["custom-tb-type"] == "definition"
    assert def_obj["attrs"]["custom-tb-label"] == "定义 2.1 (内积空间)"
    assert def_obj["attrs"]["custom-tb-pdf"] == target_pdf
    assert def_obj["attrs"]["custom-tb-anchor"] == "p1:0.0824,0.2320,0.9100,0.3680"
    assert "\\sqrt{\\langle u, u \\rangle}" in def_obj["note_md"]

    # 4. 按需转正定理/公式对象：公式 (3.4)，并关联前置依赖 -> 定义 2.1
    eq_payload = {
        "pdf": target_pdf,
        "type": "formula",
        "label": "公式 (3.4) Cauchy-Schwarz",
        "page": 2,
        "bbox": [0.0824, 0.2846, 0.9100, 0.4101],
        "deps": [def_id],
        "note_md": "由内积正定性推出的核心不等式：\n$$|\\langle u, v \\rangle| \\le \\|u\\| \\cdot \\|v\\|$$",
    }
    r_eq = client.post("/api/v1/objects/promote", json=eq_payload)
    assert r_eq.status_code == 200, r_eq.text
    eq_obj = r_eq.json()
    eq_id = eq_obj["block_id"]

    # 测试 PATCH 更新笔记并重刷属性不丢失
    updated_note = (
        "由内积正定性推出的核心不等式：\n"
        "$$|\\langle u, v \\rangle| \\le \\|u\\| \\cdot \\|v\\|$$\n"
        "取等充要条件：$u, v$ 线性相关。"
    )
    r_patch = client.patch(
        f"/api/v1/objects/{eq_id}",
        json={"note_md": updated_note, "deps": [def_id]},
    )
    assert r_patch.status_code == 200, r_patch.text
    patched_eq = r_patch.json()
    print("\n[4/5] PATCH /api/v1/objects/{block_id} (更新 KaTeX 笔记与前置依赖) =>")
    print(json.dumps(patched_eq, ensure_ascii=False, indent=2))

    assert patched_eq["attrs"]["custom-tb-type"] == "formula"
    assert patched_eq["attrs"]["custom-tb-deps"] == def_id
    assert "线性相关" in patched_eq["note_md"]
    assert "\\le \\|u\\|" in patched_eq["note_md"]

    # 5. 回显列表与双向依赖详情校验
    r_list = client.get("/api/v1/objects", params={"pdf": target_pdf})
    assert r_list.status_code == 200, r_list.text
    list_data = r_list.json()
    assert len(list_data["objects"]) >= 2

    r_detail = client.get(f"/api/v1/objects/{eq_id}")
    assert r_detail.status_code == 200, r_detail.text
    detail_data = r_detail.json()
    assert any(u["block_id"] == def_id for u in detail_data["upstream_deps"])

    r_def_detail = client.get(f"/api/v1/objects/{def_id}")
    assert r_def_detail.status_code == 200, r_def_detail.text
    def_detail_data = r_def_detail.json()
    assert any(d["block_id"] == eq_id for d in def_detail_data["dependents"])

    print(
        f"\n[5/5] GET /api/v1/objects & /objects/{{id}} 回显校验通过！\n"
        f"  - 思源结构索引文档: {list_data['index_doc_hpath']} (doc_id={list_data['index_doc_id']})\n"
        f"  - 已转正对象数: {len(list_data['objects'])}\n"
        f"  - 公式 (3.4) 上游依赖: {[u['label'] for u in detail_data['upstream_deps']]}\n"
        f"  - 定义 2.1 下游被依赖: {[d['label'] for d in def_detail_data['dependents']]}"
    )

    print("\n" + "=" * 70)
    print(" ALL PHASE 2 CHECKS PASSED! 思源按需转正、custom-tb-* 属性、前置依赖与双向笔记全部通过验收。")
    print("=" * 70)


if __name__ == "__main__":
    main()
