from __future__ import annotations

import json
import re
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


def _escape_sql(val: str) -> str:
    return val.replace("'", "''")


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
        pairs: list[tuple[str, str]] = []
        for dep_id in dep_ids:
            clean_id = dep_id.strip()
            if not clean_id:
                continue
            attrs = self._doc_exists_ast(clean_id)
            lbl = (attrs or {}).get("custom-tb-label") or clean_id[:10]
            pairs.append((clean_id, lbl))
        return pairs

    def list_objects(self, pdf: str) -> ObjectListResponse:
        doc_id, nb_id, hpath = self.find_index_doc(pdf)
        candidate_ids: list[str] = []

        # 1. Live AST traversal of index doc (0ms lag, immediate consistency)
        if doc_id:
            children = self._post("/api/block/getChildBlocks", {"id": doc_id}) or []
            for ch in children:
                cid = ch.get("id")
                if isinstance(cid, str) and cid not in candidate_ids:
                    candidate_ids.append(cid)

        # 2. Supplementary SQL union (captures blocks promoted or moved elsewhere in SiYuan)
        sql_rows = (
            self._post(
                "/api/query/sql",
                {
                    "stmt": (
                        "SELECT block_id FROM attributes "
                        f"WHERE name='custom-tb-pdf' AND value='{_escape_sql(pdf)}' "
                        "LIMIT 250"
                    )
                },
            )
            or []
        )
        for row in sql_rows:
            bid = row.get("block_id")
            if isinstance(bid, str) and bid not in candidate_ids:
                candidate_ids.append(bid)

        objects: list[PromotedObjectItem] = []
        for bid in candidate_ids:
            item = self._hydrate_block(bid, fallback_index_doc_id=doc_id or "")
            if item and item.pdf == pdf:
                objects.append(item)

        objects.sort(key=lambda o: (o.page, o.bbox[1]))

        # Phase 4: 自动水合跨书前置依赖对象，确保右侧工作台跨书依赖芯片零延迟展示书名、切片与笔记
        local_ids = {o.block_id for o in objects}
        ext_map: dict[str, PromotedObjectItem] = {}
        for obj in objects:
            for dep_id in obj.deps:
                if dep_id not in local_ids and dep_id not in ext_map:
                    ext_obj = self._hydrate_block(dep_id)
                    if ext_obj:
                        ext_map[dep_id] = ext_obj

        return ObjectListResponse(
            pdf=pdf,
            index_doc_id=doc_id,
            index_doc_hpath=hpath,
            notebook_id=nb_id,
            objects=objects,
            external_dep_objects=list(ext_map.values()),
        )

    def search_all_objects(
        self, query: str = "", exclude_pdf: str | None = None
    ) -> GlobalObjectSearchResponse:
        """Search all promoted textbook objects across every textbook in SiYuan."""
        candidate_ids: list[str] = []

        # 1. 遍历本地已知结构索引文档的实时 AST（零延迟覆盖刚转正的跨书块）
        pointers = self._read_pointers()
        for ptr_pdf, ptr_info in pointers.items():
            if exclude_pdf and ptr_pdf == exclude_pdf:
                continue
            idx_doc_id = ptr_info.get("doc_id")
            if idx_doc_id and self._doc_exists_ast(idx_doc_id):
                children = self._post("/api/block/getChildBlocks", {"id": idx_doc_id}) or []
                for ch in children:
                    cid = ch.get("id")
                    if isinstance(cid, str) and cid not in candidate_ids:
                        candidate_ids.append(cid)

        # 2. SQL 全局兜底联合检索（覆盖在任意其他思源文档中带 custom-tb-pdf 的块）
        where_clause = "WHERE name='custom-tb-pdf'"
        if exclude_pdf:
            where_clause += f" AND value!='{_escape_sql(exclude_pdf)}'"
        sql_rows = (
            self._post(
                "/api/query/sql",
                {"stmt": f"SELECT block_id FROM attributes {where_clause} LIMIT 300"},
            )
            or []
        )
        for row in sql_rows:
            bid = row.get("block_id")
            if isinstance(bid, str) and bid not in candidate_ids:
                candidate_ids.append(bid)

        q_low = query.strip().lower()
        results: list[PromotedObjectItem] = []
        for bid in candidate_ids:
            item = self._hydrate_block(bid)
            if not item:
                continue
            if exclude_pdf and item.pdf == exclude_pdf:
                continue
            if q_low:
                haystack = f"{item.label} {item.pdf} {item.note_md} {item.type}".lower()
                if q_low not in haystack:
                    continue
            results.append(item)

        results.sort(key=lambda o: (o.pdf, o.page, o.bbox[1]))
        return GlobalObjectSearchResponse(total=len(results), objects=results)

    def build_dependency_graph(
        self, pdf: str, include_cross_book: bool = True
    ) -> DependencyGraphResponse:
        """Build topological DAG of promoted formulas/definitions/theorems (including cross-book edges)."""
        book_res = self.list_objects(pdf)
        node_objs: dict[str, PromotedObjectItem] = {
            o.block_id: o for o in book_res.objects
        }

        if include_cross_book:
            for ext in book_res.external_dep_objects:
                node_objs[ext.block_id] = ext
            # 同时检查其他书中是否反向依赖了本书对象
            all_other = self.search_all_objects(exclude_pdf=pdf).objects
            local_set = {o.block_id for o in book_res.objects}
            for other in all_other:
                if any(d in local_set for d in other.deps):
                    node_objs[other.block_id] = other

        edges: list[GraphEdgeItem] = []
        parents_of: dict[str, list[str]] = {nid: [] for nid in node_objs}

        for nid, obj in list(node_objs.items()):
            for dep_id in obj.deps:
                if dep_id not in node_objs and include_cross_book:
                    hydrated_dep = self._hydrate_block(dep_id)
                    if hydrated_dep:
                        node_objs[dep_id] = hydrated_dep
                        parents_of[dep_id] = []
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
        return DependencyGraphResponse(pdf=pdf, nodes=nodes, edges=edges)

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
        return updated

    def get_object_detail(self, block_id: str) -> ObjectDetailResponse:
        current = self._hydrate_block(block_id)
        if not current:
            raise HTTPException(
                status_code=404, detail=f"未找到已转正的思源对象块: {block_id}"
            )

        upstream: list[PromotedObjectItem] = []
        for dep_id in current.deps:
            dep_obj = self._hydrate_block(dep_id)
            if dep_obj:
                upstream.append(dep_obj)

        # 查询同书及跨教材有哪些已转正对象依赖了当前块（对齐 build_dependency_graph 跨书扫描逻辑）
        candidate_map: dict[str, PromotedObjectItem] = {
            o.block_id: o for o in self.list_objects(current.pdf).objects
        }
        for other_obj in self.search_all_objects(exclude_pdf=current.pdf).objects:
            candidate_map.setdefault(other_obj.block_id, other_obj)
        dependents = [
            obj
            for obj in candidate_map.values()
            if block_id in obj.deps and obj.block_id != block_id
        ]

        # 查询思源原生反向引用 (refs 表)
        ref_rows = (
            self._post(
                "/api/query/sql",
                {
                    "stmt": (
                        "SELECT b.id, b.hpath, b.content FROM refs r "
                        "JOIN blocks b ON r.block_id = b.id "
                        f"WHERE r.def_block_id='{_escape_sql(block_id)}' "
                        "LIMIT 30"
                    )
                },
            )
            or []
        )
        backlinks = [
            BacklinkItem(
                block_id=r.get("id", ""),
                doc_hpath=r.get("hpath", ""),
                content_preview=str(r.get("content") or "")[:100],
            )
            for r in ref_rows
            if r.get("id")
        ]

        return ObjectDetailResponse(
            object=current,
            upstream_deps=upstream,
            dependents=dependents,
            backlinks=backlinks,
        )
