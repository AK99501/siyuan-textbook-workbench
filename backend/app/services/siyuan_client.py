from __future__ import annotations

import json
import re
import threading
import time
from pathlib import Path
from typing import Any

import httpx
from fastapi import HTTPException

from app.config import Settings
from app.models.siyuan_schemas import (
    TB_TYPE_LABELS_CN,
    BacklinkItem,
    DependencyGraphResponse,
    GlobalObjectSearchResponse,
    GraphEdgeItem,
    GraphNodeItem,
    ObjectDetailResponse,
    ObjectListResponse,
    PromoteObjectRequest,
    PromotedObjectItem,
    SiyuanNotebookItem,
    SiyuanStatusResponse,
    TbObjectType,
    UpdateObjectRequest,
    format_tb_anchor,
    infer_default_tb_type,
    parse_tb_anchor,
)

EMPTY_NOTE_PLACEHOLDER = "_（暂无个人笔记，可在右侧工作台或思源中直接编辑）_"

_IAL_LINE_RE = re.compile(r"^\s*\{:\s*[^}]+\}\s*$")
_AUTO_HEADER_RE = re.compile(r"^\*\*\[(?:公式|定义|定理|插图|摘录)\].*#教材工作台/")
_AUTO_DEPS_RE = re.compile(r"^前置依赖：")

_RECENT_OVERLAY_TTL_S = 30.0
_RECENT_OVERLAY_LOCK = threading.Lock()
_RECENT_OVERLAY: dict[tuple[str, str], tuple[float, PromotedObjectItem]] = {}


def _escape_sql(val: str) -> str:
    return val.replace("'", "''")


def _escape_sql_like(val: str) -> str:
    """Escape backslash, SQLite LIKE wildcards (%, _), and single quotes for `ESCAPE '\\'`."""
    return (
        val.replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
        .replace("'", "''")
    )


def _matches_search_query(item: PromotedObjectItem, q_low: str) -> bool:
    if not q_low:
        return True
    type_cn = TB_TYPE_LABELS_CN.get(item.type, "")
    haystack = f"{item.label} {item.pdf} {item.note_md} {item.type} {type_cn}".lower()
    return q_low in haystack


def _compose_blockquote_markdown(
    obj_type: TbObjectType,
    label: str,
    page: int,
    dep_refs: list[tuple[str, str]],
    note_md: str,
) -> str:
    """Format a single persistent SiYuan blockquote container block (`type='b'`)."""
    type_cn = TB_TYPE_LABELS_CN.get(obj_type, "公式")
    clean_label = label.strip() or f"p.{page} 对象"

    lines: list[str] = [
        f"**[{type_cn}] {clean_label}** · `p.{page}` #教材工作台/{type_cn}#"
    ]

    if dep_refs:
        refs_str = " 、 ".join(
            f'(({dep_id} "{dep_lbl.replace(chr(34), chr(39))}"))'
            for dep_id, dep_lbl in dep_refs
        )
        lines.append(f"前置依赖：{refs_str}")

    lines.append("")
    clean_note = note_md.strip()
    if clean_note:
        for raw_ln in clean_note.splitlines():
            stripped = raw_ln.strip()
            # 将单行 $$...$$ 规范化为独立数学块，确保思源 Lute 引擎与 KaTeX 均完美渲染块级公式
            if (
                stripped.startswith("$$")
                and stripped.endswith("$$")
                and len(stripped) > 4
                and "$$" not in stripped[2:-2]
            ):
                inner_tex = stripped[2:-2].strip()
                if lines and lines[-1] != "":
                    lines.append("")
                lines.extend(["$$", inner_tex, "$$", ""])
            else:
                lines.append(raw_ln)
        while lines and lines[-1] == "":
            lines.pop()
    else:
        lines.append(EMPTY_NOTE_PLACEHOLDER)

    return "\n".join(f"> {line}" if line else ">" for line in lines)


def _extract_note_from_kramdown(kramdown: str) -> str:
    """Extract pure user Markdown/KaTeX note from SiYuan blockquote kramdown."""
    if not kramdown:
        return ""

    cleaned_lines: list[str] = []
    for raw_line in kramdown.splitlines():
        if _IAL_LINE_RE.match(raw_line):
            continue

        line = raw_line
        if line.lstrip().startswith(">"):
            idx = line.find(">")
            line = line[idx + 1 :]
            if line.startswith(" "):
                line = line[1:]

        if _IAL_LINE_RE.match(line):
            continue
        if _AUTO_HEADER_RE.match(line.strip()):
            continue
        if _AUTO_DEPS_RE.match(line.strip()):
            continue
        if line.strip() == EMPTY_NOTE_PLACEHOLDER:
            continue

        cleaned_lines.append(line)

    text = "\n".join(cleaned_lines).strip()
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text


class SiyuanClientService:
    """Encapsulates local SiYuan Kernel HTTP API (127.0.0.1:6806) non-destructively."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.base_url = settings.siyuan_api_url.rstrip("/")
        self.token = settings.siyuan_api_token.strip()
        self.pointer_file = settings.cache_dir / "siyuan_index_docs.json"

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Token {self.token}"
        return headers

    def _post(self, endpoint: str, payload: dict[str, Any] | None = None) -> Any:
        url = f"{self.base_url}{endpoint}"
        try:
            # trust_env=False 强制绕开 Windows 全局系统代理直连本地 127.0.0.1:6806
            with httpx.Client(trust_env=False, timeout=8.0) as client:
                resp = client.post(url, headers=self._headers(), json=payload or {})
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=503,
                detail=(
                    f"无法连接本地思源笔记内核 ({self.base_url})，请确认思源桌面端已保持打开: {exc}"
                ),
            ) from exc

        if resp.status_code in (401, 403):
            raise HTTPException(
                status_code=401,
                detail="思源 API 鉴权失败 (401/403)：请在思源「设置 -> 关于 -> API token」复制 Token 填入项目 .env 的 SIYUAN_API_TOKEN",
            )

        try:
            body = resp.json()
        except ValueError as exc:
            raise HTTPException(
                status_code=502,
                detail=f"思源内核返回非 JSON 响应 (HTTP {resp.status_code})",
            ) from exc

        code = body.get("code", -1)
        if code == -1 and "auth" in str(body.get("msg", "")).lower():
            raise HTTPException(
                status_code=401,
                detail=f"思源 API Token 校验未通过: {body.get('msg')}",
            )
        if code != 0:
            raise HTTPException(
                status_code=400,
                detail=f"思源内核接口 {endpoint} 返回错误 (code={code}): {body.get('msg')}",
            )
        return body.get("data")

    def ping_quick(self) -> bool:
        try:
            with httpx.Client(trust_env=False, timeout=1.5) as client:
                resp = client.post(
                    f"{self.base_url}/api/system/version",
                    headers=self._headers(),
                    json={},
                )
            return resp.status_code == 200 and resp.json().get("code") == 0
        except Exception:
            return False

    def get_status(self) -> SiyuanStatusResponse:
        try:
            with httpx.Client(trust_env=False, timeout=3.5) as client:
                ver_resp = client.post(
                    f"{self.base_url}/api/system/version",
                    headers=self._headers(),
                    json={},
                )
                if ver_resp.status_code in (401, 403):
                    return SiyuanStatusResponse(
                        connected=True,
                        auth_ok=False,
                        api_url=self.base_url,
                        error="需要配置 SIYUAN_API_TOKEN（思源 -> 设置 -> 关于 -> API token）",
                    )
                ver_json = ver_resp.json()
                if ver_json.get("code") != 0:
                    return SiyuanStatusResponse(
                        connected=True,
                        auth_ok=False,
                        api_url=self.base_url,
                        error=str(ver_json.get("msg") or "思源鉴权异常"),
                    )

                nb_resp = client.post(
                    f"{self.base_url}/api/notebook/lsNotebooks",
                    headers=self._headers(),
                    json={},
                )
                nb_data = nb_resp.json().get("data") or {}
        except Exception as exc:
            return SiyuanStatusResponse(
                connected=False,
                auth_ok=False,
                api_url=self.base_url,
                error=f"未连接到思源桌面端 ({self.base_url}): {exc}",
            )

        notebooks = [
            SiyuanNotebookItem(
                id=n["id"],
                name=n["name"],
                closed=bool(n.get("closed", False)),
            )
            for n in nb_data.get("notebooks", [])
        ]
        open_nbs = [n for n in notebooks if not n.closed]
        configured_nb = self.settings.siyuan_index_notebook_id.strip()
        default_nb = (
            configured_nb
            if configured_nb and any(n.id == configured_nb for n in open_nbs)
            else (open_nbs[0].id if open_nbs else None)
        )

        return SiyuanStatusResponse(
            connected=True,
            auth_ok=True,
            version=str(ver_json.get("data") or ""),
            api_url=self.base_url,
            notebooks=notebooks,
            default_notebook_id=default_nb,
        )

    # -------------------- Index Doc Resolution --------------------

    def _read_pointers(self) -> dict[str, dict[str, str]]:
        if not self.pointer_file.is_file():
            return {}
        try:
            return json.loads(self.pointer_file.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def _save_pointer(
        self, pdf: str, doc_id: str, notebook_id: str, hpath: str
    ) -> None:
        data = self._read_pointers()
        data[pdf] = {
            "doc_id": doc_id,
            "notebook_id": notebook_id,
            "hpath": hpath,
        }
        self.pointer_file.parent.mkdir(parents=True, exist_ok=True)
        self.pointer_file.write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def _doc_exists_ast(self, doc_id: str) -> dict[str, str] | None:
        try:
            attrs = self._post("/api/attr/getBlockAttrs", {"id": doc_id})
            if isinstance(attrs, dict) and attrs.get("id") == doc_id:
                return attrs
        except HTTPException:
            return None
        return None

    def _build_index_hpath(self, pdf: str) -> str:
        stem = Path(pdf).stem
        safe_stem = re.sub(r'[\\/:*?"<>|]+', "_", stem).strip() or "未命名教材"
        folder = self.settings.siyuan_index_folder.rstrip("/") or "/教材工作台"
        if not folder.startswith("/"):
            folder = "/" + folder
        return f"{folder}/{safe_stem} - 结构索引"

    def find_index_doc(self, pdf: str) -> tuple[str | None, str | None, str | None]:
        """Find existing index doc `(doc_id, notebook_id, hpath)` without creating one."""
        pointers = self._read_pointers()
        if pdf in pointers:
            ptr = pointers[pdf]
            doc_id = ptr.get("doc_id", "")
            if doc_id and self._doc_exists_ast(doc_id):
                return doc_id, ptr.get("notebook_id"), ptr.get("hpath")

        # Fallback 1: SQL lookup by custom-tb-index-pdf
        rows = self._post(
            "/api/query/sql",
            {
                "stmt": (
                    "SELECT b.id, b.box, b.hpath FROM blocks b "
                    "JOIN attributes a ON b.id = a.block_id "
                    f"WHERE b.type='d' AND a.name='custom-tb-index-pdf' AND a.value='{_escape_sql(pdf)}' "
                    "LIMIT 1"
                )
            },
        )
        if rows:
            doc_id = rows[0]["id"]
            nb_id = rows[0]["box"]
            hpath = rows[0]["hpath"]
            self._save_pointer(pdf, doc_id, nb_id, hpath)
            return doc_id, nb_id, hpath

        # Fallback 2: Check hpath across open notebooks
        target_hpath = self._build_index_hpath(pdf)
        status = self.get_status()
        for nb in status.notebooks:
            if nb.closed:
                continue
            ids = self._post(
                "/api/filetree/getIDsByHPath",
                {"notebook": nb.id, "path": target_hpath},
            )
            if isinstance(ids, list) and len(ids) > 0:
                doc_id = ids[0]
                self._save_pointer(pdf, doc_id, nb.id, target_hpath)
                return doc_id, nb.id, target_hpath

        return None, status.default_notebook_id, None

    def ensure_index_doc(
        self, pdf: str, preferred_notebook_id: str | None = None
    ) -> tuple[str, str, str]:
        """Locate or create the textbook's structure index document on first promotion."""
        doc_id, nb_id, hpath = self.find_index_doc(pdf)
        if doc_id:
            return doc_id, nb_id or "", hpath or self._build_index_hpath(pdf)

        status = self.get_status()
        if not status.connected or not status.auth_ok:
            raise HTTPException(
                status_code=503,
                detail=status.error or "思源笔记未就绪",
            )

        open_nbs = [n for n in status.notebooks if not n.closed]
        if not open_nbs:
            raise HTTPException(
                status_code=400,
                detail="思源中当前没有已打开的笔记本，请先在思源中打开一个笔记本",
            )

        chosen_nb = (
            preferred_notebook_id
            if preferred_notebook_id and any(n.id == preferred_notebook_id for n in open_nbs)
            else (status.default_notebook_id or open_nbs[0].id)
        )
        target_hpath = self._build_index_hpath(pdf)
        book_name = Path(pdf).name

        intro_md = (
            f"> 本页由 **非线性数学教材阅读工作台** 按需自动维护（遵循「机器铺底，人类转正」原则，仅收录你主动转正或记笔记的对象块）。\n"
            f"> 关联教材：[{book_name}]({pdf}) (`{pdf}`) #教材工作台#"
        )
        new_doc_id = self._post(
            "/api/filetree/createDocWithMd",
            {
                "notebook": chosen_nb,
                "path": target_hpath,
                "markdown": intro_md,
            },
        )
        if not isinstance(new_doc_id, str) or not new_doc_id:
            raise HTTPException(status_code=500, detail="创建教材结构索引文档失败")

        self._post(
            "/api/attr/setBlockAttrs",
            {
                "id": new_doc_id,
                "attrs": {
                    "custom-tb-index-pdf": pdf,
                    "custom-type": "textbook-index",
                },
            },
        )
        self._save_pointer(pdf, new_doc_id, chosen_nb, target_hpath)
        return new_doc_id, chosen_nb, target_hpath

    # -------------------- Write-Through Overlay & Batch SQL --------------------

    def _record_recent_object(self, item: PromotedObjectItem) -> None:
        now = time.monotonic()
        with _RECENT_OVERLAY_LOCK:
            expired = [
                k
                for k, (ts, _) in _RECENT_OVERLAY.items()
                if now - ts > _RECENT_OVERLAY_TTL_S
            ]
            for k in expired:
                _RECENT_OVERLAY.pop(k, None)
            _RECENT_OVERLAY[(self.base_url, item.block_id)] = (now, item)

    def _get_recent_objects(self) -> dict[str, PromotedObjectItem]:
        now = time.monotonic()
        result: dict[str, PromotedObjectItem] = {}
        with _RECENT_OVERLAY_LOCK:
            expired = [
                k
                for k, (ts, _) in _RECENT_OVERLAY.items()
                if now - ts > _RECENT_OVERLAY_TTL_S
            ]
            for k in expired:
                _RECENT_OVERLAY.pop(k, None)
            for (url, bid), (_, item) in _RECENT_OVERLAY.items():
                if url == self.base_url:
                    result[bid] = item
        return result

    def _row_to_promoted_object(
        self, row: dict[str, Any], fallback_index_doc_id: str = ""
    ) -> PromotedObjectItem | None:
        block_id = str(row.get("block_id") or "").strip()
        tb_pdf = str(row.get("tb_pdf") or "").strip()
        tb_anchor = str(row.get("tb_anchor") or "").strip()
        if not block_id or not tb_pdf or not tb_anchor:
            return None

        try:
            page, bbox = parse_tb_anchor(tb_anchor)
        except ValueError:
            return None

        raw_type = str(row.get("tb_type") or "formula").strip()
        tb_type: TbObjectType = (
            raw_type  # type: ignore[assignment]
            if raw_type in TB_TYPE_LABELS_CN
            else "formula"
        )
        tb_label = str(row.get("tb_label") or "").strip() or f"p.{page} 对象"
        raw_deps = str(row.get("tb_deps") or "").strip()
        deps = [d.strip() for d in raw_deps.split(",") if d.strip()]

        markdown = str(row.get("markdown") or "")
        note_md = _extract_note_from_kramdown(markdown)
        root_id = str(row.get("root_id") or "").strip() or fallback_index_doc_id

        tb_attrs = {
            "custom-tb-type": tb_type,
            "custom-tb-label": tb_label,
            "custom-tb-pdf": tb_pdf,
            "custom-tb-anchor": tb_anchor,
            "custom-tb-deps": ",".join(deps),
        }

        return PromotedObjectItem(
            block_id=block_id,
            index_doc_id=root_id,
            siyuan_uri=f"siyuan://blocks/{block_id}",
            type=tb_type,
            label=tb_label,
            pdf=tb_pdf,
            anchor=tb_anchor,
            page=page,
            bbox=bbox,
            deps=deps,
            note_md=note_md,
            attrs=tb_attrs,
            updated_at=str(row.get("updated") or ""),
        )

    def _query_objects_batch(
        self,
        *,
        pdf_eq: str | None = None,
        exclude_pdf: str | None = None,
        block_ids: list[str] | None = None,
        dep_target_id: str | None = None,
        has_any_deps: bool = False,
        search_query: str | None = None,
        limit: int = 2000,
        fallback_index_doc_id: str = "",
    ) -> tuple[list[PromotedObjectItem], bool]:
        """Batch-hydrate promoted objects via a single aggregated SQLite query (eliminates N+1 HTTP calls)."""
        eff_limit = max(1, int(limit))
        select_cols = (
            "SELECT "
            "b.id AS block_id, "
            "b.root_id AS root_id, "
            "b.markdown AS markdown, "
            "b.updated AS updated, "
            "MAX(CASE WHEN a.name = 'custom-tb-pdf' THEN a.value END) AS tb_pdf, "
            "MAX(CASE WHEN a.name = 'custom-tb-anchor' THEN a.value END) AS tb_anchor, "
            "MAX(CASE WHEN a.name = 'custom-tb-type' THEN a.value END) AS tb_type, "
            "MAX(CASE WHEN a.name = 'custom-tb-label' THEN a.value END) AS tb_label, "
            "MAX(CASE WHEN a.name = 'custom-tb-deps' THEN a.value END) AS tb_deps "
        )

        if block_ids is not None:
            clean_ids = list(dict.fromkeys(bid.strip() for bid in block_ids if bid.strip()))
            if not clean_ids:
                return [], False
            items: list[PromotedObjectItem] = []
            chunk_size = 200
            for idx in range(0, len(clean_ids), chunk_size):
                chunk = clean_ids[idx : idx + chunk_size]
                in_clause = ", ".join(f"'{_escape_sql(bid)}'" for bid in chunk)
                stmt = (
                    f"SELECT * FROM ({select_cols}"
                    "FROM blocks b "
                    "JOIN attributes a ON a.block_id = b.id AND a.name LIKE 'custom-tb-%' "
                    f"WHERE b.id IN ({in_clause}) "
                    "GROUP BY b.id) AS obj "
                    "WHERE obj.tb_pdf IS NOT NULL AND obj.tb_pdf != '' "
                    "AND obj.tb_anchor IS NOT NULL AND obj.tb_anchor != '' "
                    f"LIMIT {len(chunk)}"
                )
                rows = self._post("/api/query/sql", {"stmt": stmt}) or []
                for row in rows:
                    parsed = self._row_to_promoted_object(
                        row, fallback_index_doc_id=fallback_index_doc_id
                    )
                    if parsed:
                        items.append(parsed)
            return items, False

        outer_conds = [
            "obj.tb_pdf IS NOT NULL",
            "obj.tb_pdf != ''",
            "obj.tb_anchor IS NOT NULL",
            "obj.tb_anchor != ''",
        ]

        if dep_target_id is not None:
            escaped_target = _escape_sql_like(dep_target_id.strip())
            inner_sql = (
                f"{select_cols}"
                "FROM attributes dep "
                "JOIN blocks b ON b.id = dep.block_id "
                "JOIN attributes a ON a.block_id = b.id AND a.name LIKE 'custom-tb-%' "
                "WHERE dep.name = 'custom-tb-deps' "
                f"AND (',' || REPLACE(dep.value, ' ', '') || ',') LIKE '%,{escaped_target},%' ESCAPE '\\' "
                "GROUP BY b.id"
            )
            if exclude_pdf:
                outer_conds.append(f"obj.tb_pdf != '{_escape_sql(exclude_pdf)}'")
        elif has_any_deps:
            inner_sql = (
                f"{select_cols}"
                "FROM attributes dep "
                "JOIN blocks b ON b.id = dep.block_id "
                "JOIN attributes a ON a.block_id = b.id AND a.name LIKE 'custom-tb-%' "
                "WHERE dep.name = 'custom-tb-deps' AND TRIM(dep.value) != '' "
                "GROUP BY b.id"
            )
            if exclude_pdf:
                outer_conds.append(f"obj.tb_pdf != '{_escape_sql(exclude_pdf)}'")
        else:
            inner_where = ["p.name = 'custom-tb-pdf'"]
            if pdf_eq is not None:
                inner_where.append(f"p.value = '{_escape_sql(pdf_eq)}'")
            elif exclude_pdf:
                inner_where.append(f"p.value != '{_escape_sql(exclude_pdf)}'")
            inner_sql = (
                f"{select_cols}"
                "FROM attributes p "
                "JOIN blocks b ON b.id = p.block_id "
                "JOIN attributes a ON a.block_id = b.id AND a.name LIKE 'custom-tb-%' "
                f"WHERE {' AND '.join(inner_where)} "
                "GROUP BY b.id"
            )

        q_low = (search_query or "").strip().lower()
        if q_low:
            escaped_q = _escape_sql_like(q_low)
            outer_conds.append(
                "("
                f"LOWER(COALESCE(obj.tb_label, '')) LIKE '%{escaped_q}%' ESCAPE '\\' "
                f"OR LOWER(COALESCE(obj.tb_pdf, '')) LIKE '%{escaped_q}%' ESCAPE '\\' "
                f"OR LOWER(COALESCE(obj.tb_type, '')) LIKE '%{escaped_q}%' ESCAPE '\\' "
                f"OR LOWER(COALESCE(obj.markdown, '')) LIKE '%{escaped_q}%' ESCAPE '\\'"
                ")"
            )

        stmt = (
            f"SELECT * FROM ({inner_sql}) AS obj "
            f"WHERE {' AND '.join(outer_conds)} "
            "ORDER BY obj.tb_pdf ASC, obj.updated DESC "
            f"LIMIT {eff_limit + 1}"
        )
        rows = self._post("/api/query/sql", {"stmt": stmt}) or []
        truncated = len(rows) > eff_limit
        sliced_rows = rows[:eff_limit]

        items = []
        for row in sliced_rows:
            parsed = self._row_to_promoted_object(
                row, fallback_index_doc_id=fallback_index_doc_id
            )
            if not parsed:
                continue
            if dep_target_id is not None and (
                dep_target_id not in parsed.deps or parsed.block_id == dep_target_id
            ):
                continue
            if q_low and not _matches_search_query(parsed, q_low):
                continue
            items.append(parsed)

        return items, truncated

    def _hydrate_many_by_ids(
        self, block_ids: list[str], fallback_index_doc_id: str = ""
    ) -> dict[str, PromotedObjectItem]:
        """Hydrate multiple block IDs via recent overlay + 1 batch SQL + fallback only for unindexed IDs."""
        clean_ids = list(dict.fromkeys(bid.strip() for bid in block_ids if bid.strip()))
        if not clean_ids:
            return {}

        recent = self._get_recent_objects()
        result: dict[str, PromotedObjectItem] = {}
        need_sql: list[str] = []
        for bid in clean_ids:
            if bid in recent:
                result[bid] = recent[bid]
            else:
                need_sql.append(bid)

        if need_sql:
            batch_objs, _ = self._query_objects_batch(
                block_ids=need_sql,
                limit=len(need_sql),
                fallback_index_doc_id=fallback_index_doc_id,
            )
            for obj in batch_objs:
                result[obj.block_id] = obj

            # 仅对尚未刷入 SQLite 索引的极少数块回退单块 AST 读取
            for bid in need_sql:
                if bid not in result:
                    hydrated = self._hydrate_block(
                        bid, fallback_index_doc_id=fallback_index_doc_id
                    )
                    if hydrated:
                        result[bid] = hydrated

        return result

    # -------------------- Object Hydrate / CRUD --------------------

    def _hydrate_block(
        self, block_id: str, fallback_index_doc_id: str = ""
    ) -> PromotedObjectItem | None:
        attrs = self._doc_exists_ast(block_id)
        if not attrs:
            return None

        tb_pdf = attrs.get("custom-tb-pdf", "").strip()
        tb_anchor = attrs.get("custom-tb-anchor", "").strip()
        if not tb_pdf or not tb_anchor:
            return None

        try:
            page, bbox = parse_tb_anchor(tb_anchor)
        except ValueError:
            return None

        raw_type = attrs.get("custom-tb-type", "formula").strip()
        tb_type: TbObjectType = (
            raw_type  # type: ignore[assignment]
            if raw_type in TB_TYPE_LABELS_CN
            else "formula"
        )
        tb_label = attrs.get("custom-tb-label", "").strip() or f"p.{page} 对象"
        raw_deps = attrs.get("custom-tb-deps", "").strip()
        deps = [d.strip() for d in raw_deps.split(",") if d.strip()]

        kd_data = self._post("/api/block/getBlockKramdown", {"id": block_id}) or {}
        kramdown = str(kd_data.get("kramdown") or "")
        note_md = _extract_note_from_kramdown(kramdown)

        tb_attrs = {
            "custom-tb-type": tb_type,
            "custom-tb-label": tb_label,
            "custom-tb-pdf": tb_pdf,
            "custom-tb-anchor": tb_anchor,
            "custom-tb-deps": ",".join(deps),
        }

        return PromotedObjectItem(
            block_id=block_id,
            index_doc_id=fallback_index_doc_id,
            siyuan_uri=f"siyuan://blocks/{block_id}",
            type=tb_type,
            label=tb_label,
            pdf=tb_pdf,
            anchor=tb_anchor,
            page=page,
            bbox=bbox,
            deps=deps,
            note_md=note_md,
            attrs=tb_attrs,
            updated_at=attrs.get("updated", ""),
        )

    def _resolve_dep_labels(self, dep_ids: list[str]) -> list[tuple[str, str]]:
        clean_ids = [d.strip() for d in dep_ids if d.strip()]
        if not clean_ids:
            return []
        hydrated_map = self._hydrate_many_by_ids(clean_ids)
        pairs: list[tuple[str, str]] = []
        for clean_id in clean_ids:
            obj = hydrated_map.get(clean_id)
            if obj:
                pairs.append((clean_id, obj.label))
            else:
                attrs = self._doc_exists_ast(clean_id)
                lbl = (attrs or {}).get("custom-tb-label") or clean_id[:10]
                pairs.append((clean_id, lbl))
        return pairs

    def list_objects(self, pdf: str) -> ObjectListResponse:
        limit = max(1, int(self.settings.siyuan_object_list_limit))
        warn_threshold = max(1, int(limit * 0.8))
        doc_id, nb_id, hpath = self.find_index_doc(pdf)

        # 1. 单次批量 SQL 聚合拉取本书全部已转正对象（避免 2*N HTTP 请求）
        sql_objs, truncated = self._query_objects_batch(
            pdf_eq=pdf,
            limit=limit,
            fallback_index_doc_id=doc_id or "",
        )
        obj_map: dict[str, PromotedObjectItem] = {o.block_id: o for o in sql_objs}

        # 2. 合并短期写穿透缓存（保障刚 promote/PATCH 后的 0ms 读写一致性）
        recent = self._get_recent_objects()
        for bid, item in recent.items():
            if item.pdf == pdf:
                obj_map[bid] = item
            elif bid in obj_map:
                obj_map.pop(bid, None)

        # 3. 索引文档实时 AST 增量补齐：仅对尚未落入 SQLite 的极少数新块做单块回退水合
        if doc_id:
            children = self._post("/api/block/getChildBlocks", {"id": doc_id}) or []
            for ch in children:
                cid = ch.get("id")
                if not isinstance(cid, str) or cid in obj_map:
                    continue
                if len(obj_map) >= limit:
                    # 仅在未满或需要确认截断时检测是否还有真实未展示对象
                    item = self._hydrate_block(cid, fallback_index_doc_id=doc_id)
                    if item and item.pdf == pdf:
                        truncated = True
                        break
                    continue
                item = self._hydrate_block(cid, fallback_index_doc_id=doc_id)
                if item and item.pdf == pdf:
                    obj_map[cid] = item

        objects = sorted(obj_map.values(), key=lambda o: (o.page, o.bbox[1]))
        if len(objects) > limit:
            objects = objects[:limit]
            truncated = True

        # Phase 4: 批量水合跨书前置依赖对象（1 次批量 SQL 代替逐块 HTTP 请求）
        local_ids = {o.block_id for o in objects}
        ext_dep_ids: list[str] = []
        seen_ext: set[str] = set()
        for obj in objects:
            for dep_id in obj.deps:
                if dep_id not in local_ids and dep_id not in seen_ext:
                    seen_ext.add(dep_id)
                    ext_dep_ids.append(dep_id)
        ext_map = self._hydrate_many_by_ids(ext_dep_ids)

        total_count = len(objects)
        near_limit = (not truncated) and (total_count >= warn_threshold)
        warning: str | None = None
        if truncated:
            warning = (
                f"本书已转正对象超过单次上限 ({limit} 条)，当前仅展示前 {limit} 条，部分对象已被截断。"
            )
        elif near_limit:
            warning = (
                f"本书已转正对象已达 {total_count} 条，接近单次加载上限 ({limit} 条)。"
            )

        return ObjectListResponse(
            pdf=pdf,
            index_doc_id=doc_id,
            index_doc_hpath=hpath,
            notebook_id=nb_id,
            objects=objects,
            external_dep_objects=list(ext_map.values()),
            total_count=total_count,
            limit=limit,
            truncated=truncated,
            near_limit=near_limit,
            warning=warning,
        )

    def search_all_objects(
        self,
        query: str = "",
        exclude_pdf: str | None = None,
        limit: int | None = None,
    ) -> GlobalObjectSearchResponse:
        """Search promoted textbook objects across books using SQL pushdown filtering + explicit truncation."""
        eff_limit = max(1, int(limit or self.settings.siyuan_global_search_limit))
        q_low = query.strip().lower()

        # 1. SQL 层先执行 exclude_pdf 与关键词 LIKE 过滤，再应用 LIMIT N+1 探测截断
        sql_objs, truncated = self._query_objects_batch(
            exclude_pdf=exclude_pdf,
            search_query=q_low or None,
            limit=eff_limit,
        )
        obj_map: dict[str, PromotedObjectItem] = {o.block_id: o for o in sql_objs}

        # 2. 合并短期写穿透缓存（0ms 覆盖刚转正或刚改笔记的跨书块）
        recent = self._get_recent_objects()
        for bid, item in recent.items():
            if exclude_pdf and item.pdf == exclude_pdf:
                obj_map.pop(bid, None)
                continue
            if _matches_search_query(item, q_low):
                obj_map[bid] = item
            else:
                obj_map.pop(bid, None)

        results = sorted(obj_map.values(), key=lambda o: (o.pdf, o.page, o.bbox[1]))
        if len(results) > eff_limit:
            results = results[:eff_limit]
            truncated = True

        warning: str | None = None
        if truncated:
            if q_low:
                warning = (
                    f"跨教材检索命中结果超过上限 ({eff_limit} 条)，仅展示前 {eff_limit} 条，请输入更精确的关键词缩小范围。"
                )
            else:
                warning = (
                    f"跨教材已转正对象超过单次上限 ({eff_limit} 条)，仅展示前 {eff_limit} 条，请输入关键词进行精准检索。"
                )

        return GlobalObjectSearchResponse(
            total=len(results),
            objects=results,
            limit=eff_limit,
            truncated=truncated,
            warning=warning,
        )

    def build_dependency_graph(
        self, pdf: str, include_cross_book: bool = True
    ) -> DependencyGraphResponse:
        """Build topological DAG of promoted formulas/definitions/theorems (including cross-book edges)."""
        book_res = self.list_objects(pdf)
        node_objs: dict[str, PromotedObjectItem] = {
            o.block_id: o for o in book_res.objects
        }
        truncated = book_res.truncated
        warnings: list[str] = [book_res.warning] if book_res.warning else []

        if include_cross_book:
            for ext in book_res.external_dep_objects:
                node_objs[ext.block_id] = ext

            # 仅批量查询其他书中 custom-tb-deps 非空的对象，避免全库水合所有无依赖块
            local_set = {o.block_id for o in book_res.objects}
            if local_set:
                cross_limit = max(1, int(self.settings.siyuan_global_search_limit))
                cross_candidates, cross_trunc = self._query_objects_batch(
                    exclude_pdf=pdf,
                    has_any_deps=True,
                    limit=cross_limit,
                )
                cross_map: dict[str, PromotedObjectItem] = {
                    o.block_id: o for o in cross_candidates
                }
                for bid, item in self._get_recent_objects().items():
                    if item.pdf != pdf:
                        if item.deps:
                            cross_map[bid] = item
                        else:
                            cross_map.pop(bid, None)

                for other in cross_map.values():
                    if any(d in local_set for d in other.deps):
                        node_objs[other.block_id] = other

                if cross_trunc:
                    truncated = True
                    warnings.append(
                        f"跨教材反向依赖扫描触及上限 ({cross_limit} 条)，部分跨书下游节点可能未完整显示。"
                    )

            # 批量补齐可能存在的多级跨书上游节点
            missing_dep_ids = list(
                dict.fromkeys(
                    dep_id
                    for obj in node_objs.values()
                    for dep_id in obj.deps
                    if dep_id not in node_objs
                )
            )
            if missing_dep_ids:
                extra_map = self._hydrate_many_by_ids(missing_dep_ids)
                for dep_id, dep_obj in extra_map.items():
                    node_objs[dep_id] = dep_obj

        edges: list[GraphEdgeItem] = []
        parents_of: dict[str, list[str]] = {nid: [] for nid in node_objs}

        for nid, obj in list(node_objs.items()):
            for dep_id in obj.deps:
                if dep_id in node_objs and dep_id != nid:
                    edges.append(GraphEdgeItem(source=dep_id, target=nid))
                    parents_of.setdefault(nid, []).append(dep_id)

        # 计算带环保护的拓扑分层深度 (0 = 基础定义/公理 -> 1 -> 2 ...)
        memo_layer: dict[str, int] = {}
        visiting: set[str] = set()

        def _calc_layer(nid: str) -> int:
            if nid in memo_layer:
                return memo_layer[nid]
            if nid in visiting:
                return 0
            visiting.add(nid)
            p_list = parents_of.get(nid, [])
            depth = 0 if not p_list else 1 + max(_calc_layer(p) for p in p_list)
            visiting.remove(nid)
            memo_layer[nid] = depth
            return depth

        nodes: list[GraphNodeItem] = []
        for nid, obj in node_objs.items():
            nodes.append(
                GraphNodeItem(
                    id=nid,
                    label=obj.label,
                    type=obj.type,
                    pdf=obj.pdf,
                    book_name=Path(obj.pdf).stem,
                    page=obj.page,
                    bbox=obj.bbox,
                    has_note=bool(obj.note_md.strip()),
                    is_external=(obj.pdf != pdf),
                    layer=_calc_layer(nid),
                )
            )

        nodes.sort(key=lambda n: (n.layer, n.is_external, n.page, n.bbox[1]))
        return DependencyGraphResponse(
            pdf=pdf,
            nodes=nodes,
            edges=edges,
            truncated=truncated,
            warning="；".join(warnings) if warnings else None,
        )

    def promote_object(self, req: PromoteObjectRequest) -> PromotedObjectItem:
        obj_type: TbObjectType = req.type or infer_default_tb_type(req.label)
        anchor = format_tb_anchor(req.page, req.bbox)
        clean_deps = list(dict.fromkeys(d.strip() for d in req.deps if d.strip()))

        # 防重复转正：若同一教材、同一页且高度重合的对象已转正，直接合并更新原块
        existing_list = self.list_objects(req.pdf)
        for ex in existing_list.objects:
            if (
                ex.page == req.page
                and abs(ex.bbox[1] - req.bbox[1]) < 0.018
                and abs(ex.bbox[3] - req.bbox[3]) < 0.025
            ):
                merged_deps = list(dict.fromkeys([*ex.deps, *clean_deps]))
                merged_note = req.note_md if req.note_md.strip() else ex.note_md
                return self.update_object(
                    ex.block_id,
                    UpdateObjectRequest(
                        type=obj_type,
                        label=req.label,
                        page=req.page,
                        bbox=req.bbox,
                        deps=merged_deps,
                        note_md=merged_note,
                    ),
                )

        index_doc_id, _, _ = self.ensure_index_doc(req.pdf, req.notebook_id)
        dep_refs = self._resolve_dep_labels(clean_deps)
        md = _compose_blockquote_markdown(
            obj_type=obj_type,
            label=req.label,
            page=req.page,
            dep_refs=dep_refs,
            note_md=req.note_md,
        )

        op_res = self._post(
            "/api/block/appendBlock",
            {
                "dataType": "markdown",
                "data": md,
                "parentID": index_doc_id,
            },
        )
        try:
            new_block_id = op_res[0]["doOperations"][0]["id"]
        except (KeyError, IndexError, TypeError) as exc:
            raise HTTPException(
                status_code=500,
                detail=f"解析思源新建块 ID 失败: {op_res}",
            ) from exc

        attrs_to_set: dict[str, str] = {
            "custom-tb-type": obj_type,
            "custom-tb-label": req.label.strip(),
            "custom-tb-pdf": req.pdf,
            "custom-tb-anchor": anchor,
            "custom-tb-deps": ",".join(clean_deps),
        }
        self._post(
            "/api/attr/setBlockAttrs",
            {"id": new_block_id, "attrs": attrs_to_set},
        )

        hydrated = self._hydrate_block(new_block_id, fallback_index_doc_id=index_doc_id)
        if not hydrated:
            raise HTTPException(status_code=500, detail="新建转正块读取校验失败")
        self._record_recent_object(hydrated)
        return hydrated

    def update_object(
        self, block_id: str, req: UpdateObjectRequest
    ) -> PromotedObjectItem:
        current = self._hydrate_block(block_id)
        if not current:
            raise HTTPException(
                status_code=404, detail=f"未找到已转正的思源对象块: {block_id}"
            )

        next_type: TbObjectType = req.type if req.type is not None else current.type
        next_label = (
            req.label.strip()
            if req.label is not None and req.label.strip()
            else current.label
        )
        next_page = req.page if req.page is not None else current.page
        next_bbox = req.bbox if req.bbox is not None else current.bbox
        next_anchor = format_tb_anchor(next_page, next_bbox)
        next_deps = (
            list(dict.fromkeys(d.strip() for d in req.deps if d.strip() and d.strip() != block_id))
            if req.deps is not None
            else current.deps
        )
        next_note = req.note_md if req.note_md is not None else current.note_md

        dep_refs = self._resolve_dep_labels(next_deps)
        new_md = _compose_blockquote_markdown(
            obj_type=next_type,
            label=next_label,
            page=next_page,
            dep_refs=dep_refs,
            note_md=next_note,
        )

        self._post(
            "/api/block/updateBlock",
            {
                "dataType": "markdown",
                "data": new_md,
                "id": block_id,
            },
        )

        # updateBlock 会重建块 AST，必须紧接着重刷 custom-tb-* 属性确保持久化零丢失
        attrs_to_set: dict[str, str] = {
            "custom-tb-type": next_type,
            "custom-tb-label": next_label,
            "custom-tb-pdf": current.pdf,
            "custom-tb-anchor": next_anchor,
            "custom-tb-deps": ",".join(next_deps),
        }
        self._post(
            "/api/attr/setBlockAttrs",
            {"id": block_id, "attrs": attrs_to_set},
        )

        updated = self._hydrate_block(block_id, fallback_index_doc_id=current.index_doc_id)
        if not updated:
            raise HTTPException(status_code=500, detail="更新思源对象块后读取失败")
        self._record_recent_object(updated)
        return updated

    def get_object_detail(self, block_id: str) -> ObjectDetailResponse:
        current = self._hydrate_block(block_id)
        if not current:
            raise HTTPException(
                status_code=404, detail=f"未找到已转正的思源对象块: {block_id}"
            )

        # 1. 批量水合上游前置依赖（1 次批量 SQL）
        upstream_map = self._hydrate_many_by_ids(current.deps)
        upstream = [upstream_map[d] for d in current.deps if d in upstream_map]

        # 2. 精准反查下游依赖本块的对象（单次定向 SQL + 写穿透缓存，消除全库 N+1 遍历）
        dep_limit = max(1, int(self.settings.siyuan_dependents_limit))
        sql_deps, dependents_truncated = self._query_objects_batch(
            dep_target_id=block_id,
            limit=dep_limit,
        )
        dep_map: dict[str, PromotedObjectItem] = {o.block_id: o for o in sql_deps}
        for bid, item in self._get_recent_objects().items():
            if bid == block_id:
                continue
            if block_id in item.deps:
                dep_map[bid] = item
            else:
                dep_map.pop(bid, None)

        dependents = sorted(dep_map.values(), key=lambda o: (o.pdf, o.page, o.bbox[1]))
        if len(dependents) > dep_limit:
            dependents = dependents[:dep_limit]
            dependents_truncated = True

        # 3. 查询思源原生反向引用 (refs 表)，使用 LIMIT N+1 精确探测截断并统计总数
        bl_limit = max(1, int(self.settings.siyuan_backlinks_limit))
        escaped_bid = _escape_sql(block_id)
        ref_rows = (
            self._post(
                "/api/query/sql",
                {
                    "stmt": (
                        "SELECT b.id, b.hpath, b.content FROM refs r "
                        "JOIN blocks b ON r.block_id = b.id "
                        f"WHERE r.def_block_id='{escaped_bid}' "
                        f"LIMIT {bl_limit + 1}"
                    )
                },
            )
            or []
        )
        backlinks_truncated = len(ref_rows) > bl_limit
        backlinks = [
            BacklinkItem(
                block_id=r.get("id", ""),
                doc_hpath=r.get("hpath", ""),
                content_preview=str(r.get("content") or "")[:100],
            )
            for r in ref_rows[:bl_limit]
            if r.get("id")
        ]

        backlinks_total = len(backlinks)
        if backlinks_truncated:
            cnt_rows = (
                self._post(
                    "/api/query/sql",
                    {
                        "stmt": (
                            "SELECT COUNT(*) AS cnt FROM refs r "
                            "JOIN blocks b ON r.block_id = b.id "
                            f"WHERE r.def_block_id='{escaped_bid}' "
                            "LIMIT 1"
                        )
                    },
                )
                or []
            )
            if cnt_rows and isinstance(cnt_rows[0].get("cnt"), int):
                backlinks_total = max(backlinks_total, int(cnt_rows[0]["cnt"]))

        warnings: list[str] = []
        if dependents_truncated:
            warnings.append(
                f"下游依赖对象超过单次上限 ({dep_limit} 条)，当前仅展示前 {dep_limit} 条。"
            )
        if backlinks_truncated:
            warnings.append(
                f"思源原生反向引用共 {backlinks_total} 条，当前仅展示前 {bl_limit} 条。"
            )

        return ObjectDetailResponse(
            object=current,
            upstream_deps=upstream,
            dependents=dependents,
            backlinks=backlinks,
            dependents_limit=dep_limit,
            dependents_truncated=dependents_truncated,
            backlinks_total=backlinks_total,
            backlinks_limit=bl_limit,
            backlinks_truncated=backlinks_truncated,
            warning="；".join(warnings) if warnings else None,
        )
