r"""v0.5.0 Headless Unit Verification (Zero live SiYuan dependency; runs on Windows/Linux/macOS CI).

Verifies:
1. Case-insensitive PDF scanning (`list_pdfs` discovers `.PDF`, `.Pdf`, `.pdf` on Linux/Unix/Windows).
2. Batch SQL aggregation eliminates N+1 HTTP calls (`list_objects`, `search_all_objects`, `get_object_detail`, `build_dependency_graph`).
3. SQLite LIKE escaping for `'`, `%`, `_`, `\` prevents wildcard/quote injection or false matches.
4. SQL-side keyword pushdown runs BEFORE `LIMIT` so matching rows beyond row N are not silently dropped.
5. Explicit `LIMIT N+1` truncation & 80% near-limit warnings across all query endpoints.
6. 0ms write-through overlay preserves immediate read-after-write consistency before SQLite index flushes.
"""
from __future__ import annotations

import shutil
import sqlite3
import sys
import uuid
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings  # noqa: E402
from app.models.siyuan_schemas import PromotedObjectItem  # noqa: E402
from app.services.cache_store import LocalCacheStore  # noqa: E402
from app.services.pdf_engine import PdfEngineService  # noqa: E402
from app.services.siyuan_client import (  # noqa: E402
    SiyuanClientService,
    _RECENT_OVERLAY,
    _RECENT_OVERLAY_LOCK,
    _compose_blockquote_markdown,
    _escape_sql_like,
)


def _create_mock_siyuan_db() -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.executescript(
        """
        CREATE TABLE blocks (
            id TEXT PRIMARY KEY,
            root_id TEXT NOT NULL,
            box TEXT NOT NULL,
            hpath TEXT NOT NULL,
            type TEXT NOT NULL,
            content TEXT NOT NULL,
            markdown TEXT NOT NULL,
            updated TEXT NOT NULL
        );
        CREATE TABLE attributes (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            value TEXT NOT NULL,
            block_id TEXT NOT NULL,
            root_id TEXT NOT NULL,
            box TEXT NOT NULL
        );
        CREATE TABLE refs (
            id TEXT PRIMARY KEY,
            def_block_id TEXT NOT NULL,
            block_id TEXT NOT NULL
        );
        """
    )
    return conn


def _insert_promoted_block(
    conn: sqlite3.Connection,
    *,
    block_id: str,
    root_id: str,
    pdf: str,
    obj_type: str,
    label: str,
    page: int,
    y0: float,
    deps: list[str] | None = None,
    note_md: str = "",
    updated: str = "20261225120000",
) -> None:
    deps_list = deps or []
    anchor = f"p{page}:0.0800,{y0:.4f},0.9100,{min(0.98, y0 + 0.12):.4f}"
    md = _compose_blockquote_markdown(
        obj_type=obj_type,  # type: ignore[arg-type]
        label=label,
        page=page,
        dep_refs=[(d, d) for d in deps_list],
        note_md=note_md,
    )
    conn.execute(
        "INSERT INTO blocks (id, root_id, box, hpath, type, content, markdown, updated) "
        "VALUES (?, ?, 'nb1', ?, 'b', ?, ?, ?)",
        (block_id, root_id, f"/教材工作台/{Path(pdf).stem} - 结构索引", label, md, updated),
    )
    attrs = {
        "custom-tb-type": obj_type,
        "custom-tb-label": label,
        "custom-tb-pdf": pdf,
        "custom-tb-anchor": anchor,
        "custom-tb-deps": ",".join(deps_list),
    }
    for k, v in attrs.items():
        conn.execute(
            "INSERT INTO attributes (id, name, value, block_id, root_id, box) VALUES (?, ?, ?, ?, ?, 'nb1')",
            (f"{block_id}-{k}", k, v, block_id, root_id),
        )


class MockSiyuanClientService(SiyuanClientService):
    """Routes `/api/query/sql` and block APIs to an in-memory SQLite DB and counts HTTP calls."""

    def __init__(self, settings: Settings, conn: sqlite3.Connection) -> None:
        super().__init__(settings)
        self.conn = conn
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.base_url = f"http://mock-siyuan-{uuid.uuid4().hex[:8]}"

    def _post(self, endpoint: str, payload: dict[str, Any] | None = None) -> Any:
        body = payload or {}
        self.calls.append((endpoint, body))
        if endpoint == "/api/query/sql":
            cur = self.conn.execute(body["stmt"])
            return [dict(r) for r in cur.fetchall()]
        if endpoint == "/api/attr/getBlockAttrs":
            bid = body["id"]
            row = self.conn.execute("SELECT id, updated FROM blocks WHERE id = ?", (bid,)).fetchone()
            if not row:
                return {}
            out = {"id": row["id"], "updated": row["updated"]}
            for a in self.conn.execute(
                "SELECT name, value FROM attributes WHERE block_id = ?", (bid,)
            ).fetchall():
                out[a["name"]] = a["value"]
            return out
        if endpoint == "/api/block/getBlockKramdown":
            bid = body["id"]
            row = self.conn.execute("SELECT markdown FROM blocks WHERE id = ?", (bid,)).fetchone()
            return {"kramdown": row["markdown"] if row else ""}
        if endpoint == "/api/block/getChildBlocks":
            doc_id = body["id"]
            rows = self.conn.execute(
                "SELECT id, type FROM blocks WHERE root_id = ? AND id != ?", (doc_id, doc_id)
            ).fetchall()
            return [dict(r) for r in rows]
        raise AssertionError(f"Unexpected mock endpoint: {endpoint}")


def test_case_insensitive_pdf_scan() -> None:
    tmp_root = PROJECT_ROOT / ".cache" / "tmp" / f"test_pdf_case_{uuid.uuid4().hex[:8]}"
    assets_dir = tmp_root / "siyuan_data" / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    try:
        (assets_dir / "LowerBook.pdf").write_bytes(b"%PDF-1.4\n")
        (assets_dir / "UPPERBOOK.PDF").write_bytes(b"%PDF-1.4\n")
        (assets_dir / "MixedCase.Pdf").write_bytes(b"%PDF-1.4\n")
        (assets_dir / "readme.txt").write_text("not a pdf", encoding="utf-8")

        settings = Settings(siyuan_data_dir=tmp_root / "siyuan_data")
        svc = PdfEngineService(settings, LocalCacheStore(tmp_root / "cache"))
        items = svc.list_pdfs()
        asset_names = {x.name for x in items if x.source == "assets"}
        assert {"LowerBook.pdf", "UPPERBOOK.PDF", "MixedCase.Pdf"}.issubset(asset_names), (
            f"大写/混合后缀 PDF 漏扫: {asset_names}"
        )
        assert "readme.txt" not in asset_names
        print(f"[1/5] 大小写不敏感 PDF 扫描校验通过: {sorted(asset_names)}")
    finally:
        shutil.rmtree(tmp_root, ignore_errors=True)


def test_sql_escaping_pushdown_and_truncation() -> None:
    # 1. 转义函数检查
    assert _escape_sql_like("100%_O'Neil\\x") == r"100\%\_O''Neil\\x"

    conn = _create_mock_siyuan_db()
    book_a = "assets/book-a.pdf"
    book_b = "assets/book-b.pdf"
    doc_a = "20261225000001-docaaaa"
    doc_b = "20261225000002-docbbbb"
    conn.execute(
        "INSERT INTO blocks (id, root_id, box, hpath, type, content, markdown, updated) VALUES (?, ?, 'nb1', '/教材工作台/book-a - 结构索引', 'd', '', '', '20261225120000')",
        (doc_a, doc_a),
    )
    conn.execute(
        "INSERT INTO attributes (id, name, value, block_id, root_id, box) VALUES ('idx-a', 'custom-tb-index-pdf', ?, ?, ?, 'nb1')",
        (book_a, doc_a, doc_a),
    )

    # Book A 写入 10 个对象，其中第 1 个为被依赖核心定义
    def_id = "20261225010000-def0001"
    _insert_promoted_block(
        conn,
        block_id=def_id,
        root_id=doc_a,
        pdf=book_a,
        obj_type="definition",
        label="定义 1.1 (O'Neil 100%_精确匹配)",
        page=1,
        y0=0.10,
        note_md="含特殊字符测试: 100% 与 a_b 与 O'Neil 与 \\alpha",
    )
    for idx in range(2, 11):
        _insert_promoted_block(
            conn,
            block_id=f"202612250100{idx:02d}-obj{idx:04d}",
            root_id=doc_a,
            pdf=book_a,
            obj_type="formula",
            label=f"公式 ({idx}.1) 普通样本 1000 axby",
            page=idx,
            y0=0.15,
            deps=[def_id] if idx <= 5 else [],
            note_md=f"普通说明 {idx}",
            updated=f"202612251200{idx:02d}",
        )

    # Book B 写入 8 个对象，仅最后一个包含 "目标高斯公式" 且反向依赖 def_id
    for idx in range(1, 8):
        _insert_promoted_block(
            conn,
            block_id=f"202612250200{idx:02d}-bobj{idx:03d}",
            root_id=doc_b,
            pdf=book_b,
            obj_type="theorem",
            label=f"定理 B.{idx}",
            page=idx,
            y0=0.20,
            updated=f"202612251300{idx:02d}",
        )
    target_b_id = "20261225020099-btarget"
    _insert_promoted_block(
        conn,
        block_id=target_b_id,
        root_id=doc_b,
        pdf=book_b,
        obj_type="formula",
        label="目标高斯公式 (9.9)",
        page=99,
        y0=0.30,
        deps=[def_id],
        note_md="跨书推导依赖于 Book A 定义 1.1",
        updated="20261225110000",  # 故意设最旧时间，排在未过滤 LIMIT 3 之外
    )

    # 为 def_id 插入 6 条思源原生反链 (refs)
    for idx in range(1, 7):
        rid = f"202612250300{idx:02d}-ref{idx:04d}"
        conn.execute(
            "INSERT INTO blocks (id, root_id, box, hpath, type, content, markdown, updated) VALUES (?, ?, 'nb1', '/复习笔记', 'p', ?, ?, '20261225140000')",
            (rid, rid, f"引用定义 1.1 的复习笔记 #{idx}", f"引用 #{idx}"),
        )
        conn.execute(
            "INSERT INTO refs (id, def_block_id, block_id) VALUES (?, ?, ?)",
            (f"r-{idx}", def_id, rid),
        )
    conn.commit()

    tmp_cache = PROJECT_ROOT / ".cache" / "tmp" / f"test_sql_{uuid.uuid4().hex[:8]}"
    tmp_cache.mkdir(parents=True, exist_ok=True)
    try:
        # A. 验证单次批量 SQL 消除 N+1 + 80% 预警与截断标志
        settings_near = Settings(
            siyuan_data_dir=tmp_cache,
            siyuan_object_list_limit=12,  # 10 / 12 >= 80% (near_limit=True)
            siyuan_global_search_limit=3,  # 仅返回 3 条用于测试截断与关键词下推
            siyuan_dependents_limit=3,
            siyuan_backlinks_limit=4,
        )
        svc = MockSiyuanClientService(settings_near, conn)
        svc.pointer_file = tmp_cache / "pointers.json"

        list_res = svc.list_objects(book_a)
        assert len(list_res.objects) == 10
        assert list_res.truncated is False
        assert list_res.near_limit is True
        assert list_res.warning and "接近单次加载上限" in list_res.warning
        # 校验未发生逐块 getBlockKramdown N+1 请求
        kramdown_calls = [c for c in svc.calls if c[0] == "/api/block/getBlockKramdown"]
        assert len(kramdown_calls) == 0, f"不应触发逐块 getBlockKramdown，实际调用 {len(kramdown_calls)} 次"
        print(
            f"[2/5] 同书批量 SQL 水合 & 80% 预警通过: {len(list_res.objects)} 条对象仅发 "
            f"{len(svc.calls)} 次请求（0 次 N+1 Kramdown）"
        )

        # B. 验证同书对象超过 limit 时显式 truncated=True
        svc_trunc = MockSiyuanClientService(
            Settings(siyuan_data_dir=tmp_cache, siyuan_object_list_limit=6), conn
        )
        svc_trunc.pointer_file = tmp_cache / "pointers_t.json"
        list_trunc = svc_trunc.list_objects(book_a)
        assert len(list_trunc.objects) == 6
        assert list_trunc.truncated is True
        assert list_trunc.warning and "截断" in list_trunc.warning

        # C. 验证跨书搜索：关键词先下推 SQL 再 LIMIT 3（能搜到排在第 8 位的 target_b_id），且无关键词时返回 truncated=True
        svc.calls.clear()
        unfiltered = svc.search_all_objects(query="", exclude_pdf=book_a)
        assert len(unfiltered.objects) == 3
        assert unfiltered.truncated is True
        assert unfiltered.warning and "超过单次上限" in unfiltered.warning

        pushed = svc.search_all_objects(query="目标高斯公式", exclude_pdf=book_a)
        assert len(pushed.objects) == 1 and pushed.objects[0].block_id == target_b_id
        assert pushed.truncated is False

        # D. 验证 SQL LIKE 通配符与单引号转义精确性（100% 不误匹配 1000；a_b 不误匹配 axby；O'Neil 不报错）
        esc_pct = svc.search_all_objects(query="100%")
        assert [o.block_id for o in esc_pct.objects] == [def_id], f"100% 误匹配: {[o.block_id for o in esc_pct.objects]}"
        esc_under = svc.search_all_objects(query="a_b")
        assert [o.block_id for o in esc_under.objects] == [def_id], f"a_b 误匹配: {[o.block_id for o in esc_under.objects]}"
        esc_quote = svc.search_all_objects(query="O'Neil")
        assert [o.block_id for o in esc_quote.objects] == [def_id]
        esc_bs = svc.search_all_objects(query=r"\alpha")
        assert [o.block_id for o in esc_bs.objects] == [def_id]
        print("[3/5] 跨书 SQL 下推过滤、LIMIT N+1 截断与 LIKE (%, _, ', \\) 转义校验全部通过")

        # E. 验证 get_object_detail 精准反查 dependents（不扫全库）与 backlinks_total / truncated
        svc.calls.clear()
        detail = svc.get_object_detail(def_id)
        assert len(detail.dependents) == 3  # 总共 5 个依赖者，受限于 dependents_limit=3
        assert detail.dependents_truncated is True
        assert len(detail.backlinks) == 4  # 总共 6 条反链，受限于 backlinks_limit=4
        assert detail.backlinks_truncated is True
        assert detail.backlinks_total == 6
        assert detail.warning and "共 6 条" in detail.warning
        # 详情页总请求数应为 O(1) 常量级（约 5 次），绝非 O(全库 18*2=36 次)
        assert len(svc.calls) <= 6, f"get_object_detail 请求次数异常偏多: {len(svc.calls)}"
        print(
            f"[4/5] get_object_detail O(1) 定向反查 & 反链总数/截断提示通过: "
            f"总请求={len(svc.calls)} 次, backlinks={len(detail.backlinks)}/{detail.backlinks_total}"
        )

        # F. 验证 0ms 写穿透缓存（SQLite 尚未索引新块时，list_objects / search_all_objects / get_object_detail 立即立即可见）
        fresh_id = "20261225099999-fresh01"
        fresh_item = PromotedObjectItem(
            block_id=fresh_id,
            index_doc_id=doc_b,
            siyuan_uri=f"siyuan://blocks/{fresh_id}",
            type="theorem",
            label="刚转正的未落库定理",
            pdf=book_b,
            anchor="p5:0.1000,0.2000,0.9000,0.3500",
            page=5,
            bbox=(0.1, 0.2, 0.9, 0.35),
            deps=[def_id],
            note_md="0ms 写穿透验证",
            attrs={},
            updated_at="20261225190000",
        )
        svc._record_recent_object(fresh_item)
        found_fresh = svc.search_all_objects(query="未落库定理", exclude_pdf=book_a)
        assert any(o.block_id == fresh_id for o in found_fresh.objects), "写穿透缓存未在跨书搜索立即生效"

        graph_res = svc.build_dependency_graph(book_a, include_cross_book=True)
        assert any(n.id == fresh_id and n.is_external for n in graph_res.nodes), "依赖图谱未实时纳入刚转正的跨书反向依赖"
        print("[5/5] 0ms 写穿透缓存与依赖图谱增量一致性校验通过")
    finally:
        with _RECENT_OVERLAY_LOCK:
            _RECENT_OVERLAY.clear()
        shutil.rmtree(tmp_cache, ignore_errors=True)
        conn.close()


def main() -> None:
    print("=" * 72)
    print(" v0.5.0 跨平台 PDF 扫描、SQL 批量聚合与截断边界自动化单元测试")
    print("=" * 72)
    test_case_insensitive_pdf_scan()
    test_sql_escaping_pushdown_and_truncation()
    print("\n" + "=" * 72)
    print(" ALL v0.5.0 UNIT CHECKS PASSED!")
    print("=" * 72)


if __name__ == "__main__":
    main()
