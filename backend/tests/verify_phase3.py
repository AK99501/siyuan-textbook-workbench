r"""Phase 3 Automated Single-Process Hosting, Silent Auto-Start & Plugin Bundle Verification.

Usage:
    Windows:     .\backend\.venv\Scripts\python.exe .\backend\tests\verify_phase3.py
    Linux/macOS: ./backend/.venv/bin/python ./backend/tests/verify_phase3.py
"""
from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path

import httpx

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.main import app  # noqa: E402


def _terminate_spawned(proc: subprocess.Popen[bytes]) -> None:
    if sys.platform == "win32":
        subprocess.run(
            ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        return

    # Unix: 结束通过 start_new_session=True 创建的独立进程组（包含 exec 后的 uvicorn）
    try:
        pgid = os.getpgid(proc.pid)
        os.killpg(pgid, signal.SIGTERM)
        proc.wait(timeout=5)
    except ProcessLookupError:
        pass
    except Exception:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:
            proc.kill()


def main() -> None:
    print("=" * 72)
    print(f" Phase 3 单进程静态托管、思源插件产物与后台自启闭环验收脚本 ({sys.platform})")
    print("=" * 72)

    settings = get_settings()
    client = TestClient(app)

    # 1. 验证 FastAPI 单进程静态托管 (/ & /workbench & /assets/*)
    r_root = client.get("/")
    assert r_root.status_code == 200, f"GET / 失败: {r_root.text}"
    assert '<div id="root"></div>' in r_root.text

    r_wb = client.get(
        "/workbench",
        params={
            "pdf": "samples/经典力学新讲-2023.pdf",
            "docId": "20261220214605-md1qzda",
            "mode": "embedded",
        },
    )
    assert r_wb.status_code == 200, r_wb.text

    js_match = re.search(r'src="(/assets/index-[^"]+\.js)"', r_root.text)
    css_match = re.search(r'href="(/assets/index-[^"]+\.css)"', r_root.text)
    assert js_match and css_match, "index.html 未正确引用打包后的 /assets/* 静态资源"

    r_js = client.get(js_match.group(1))
    r_css = client.get(css_match.group(1))
    assert r_js.status_code == 200 and len(r_js.content) > 50_000
    assert r_css.status_code == 200 and len(r_css.content) > 5_000

    # 校验 PDF.js 离线 CMap (Adobe-GB1 / Identity-H) 与 standard_fonts 托管
    for asset_path in [
        "/pdfjs/cmaps/Adobe-GB1-UCS2.bcmap",
        "/pdfjs/cmaps/UniGB-UTF16-H.bcmap",
        "/pdfjs/standard_fonts/FoxitFixed.pfb",
    ]:
        r_font_asset = client.get(asset_path)
        assert (
            r_font_asset.status_code == 200 and len(r_font_asset.content) > 100
        ), f"PDF.js 离线字体映射资源缺失: {asset_path} (HTTP {r_font_asset.status_code})"

    print(
        f"\n[1/4] FastAPI 单进程静态托管 & PDF.js 离线 CMap/标准字体校验通过:\n"
        f"  - GET / & /workbench?mode=embedded => HTTP 200\n"
        f"  - {js_match.group(1)} ({len(r_js.content) // 1024} KB) & {css_match.group(1)} ({len(r_css.content) // 1024} KB) => HTTP 200\n"
        f"  - /pdfjs/cmaps/Adobe-GB1-UCS2.bcmap & /pdfjs/standard_fonts/FoxitFixed.pfb => HTTP 200"
    )

    # 2. 验证思源插件编译产物（以及在思源目录已部署时的部署目录完整性）
    plugin_dist = PROJECT_ROOT / "plugin" / "dist"
    deployed_dir = settings.siyuan_data_dir / "plugins" / "siyuan-textbook-workbench"
    required_files = [
        "plugin.json",
        "index.js",
        "index.css",
        "README.md",
        "i18n/zh_CN.json",
        "i18n/en_US.json",
    ]
    folders_to_check: list[tuple[str, Path]] = [("本地构建产物", plugin_dist)]
    deployed_checked = False
    if deployed_dir.is_dir():
        folders_to_check.append(("思源插件目录", deployed_dir))
        deployed_checked = True

    for folder_label, folder in folders_to_check:
        for rel in required_files:
            fp = folder / rel
            assert fp.is_file() and fp.stat().st_size > 0, f"{folder_label} 缺少文件: {fp}"

    manifest_root = deployed_dir if deployed_checked else plugin_dist
    manifest = json.loads((manifest_root / "plugin.json").read_text(encoding="utf-8"))
    assert manifest["name"] == "siyuan-textbook-workbench"
    index_kb = round((manifest_root / "index.js").stat().st_size / 1024, 1)
    deploy_note = (
        f"已部署路径: {deployed_dir}"
        if deployed_checked
        else f"未检测到已同步的思源插件目录 ({deployed_dir})，已跳过宿主机部署校验（CI/无思源环境正常）"
    )
    print(
        f"\n[2/4] 思源插件编译与产物校验通过:\n"
        f"  - 插件包名: {manifest['name']} v{manifest['version']}\n"
        f"  - {deploy_note}\n"
        f"  - index.js 体积: {index_kb} KB"
    )

    # 3. 验证 CORS 放行思源动态本地端口 (如 60172) 且拒绝不安全的 null Origin
    r_local_origin = client.get("/health", headers={"Origin": "http://127.0.0.1:60172"})
    assert r_local_origin.status_code == 200
    allow_hdr = r_local_origin.headers.get("access-control-allow-origin")
    assert allow_hdr == "http://127.0.0.1:60172", f"CORS 未放行本地随机端口: {allow_hdr}"

    r_null_origin = client.get("/health", headers={"Origin": "null"})
    assert r_null_origin.status_code == 200
    assert (
        "access-control-allow-origin" not in r_null_origin.headers
    ), f"CORS 不应放行 Origin=null: {r_null_origin.headers.get('access-control-allow-origin')}"
    print("\n[3/4] 思源随机端口 (60172) CORS 放行与 null Origin 拒绝校验通过")

    # 4. 跨平台演练后台静默拉起与 /health 探测闭环（Windows: start-backend.cmd；Linux/macOS: start-prod.sh）
    is_windows = sys.platform == "win32"
    launcher_script = (
        PROJECT_ROOT / "scripts" / "start-backend.cmd"
        if is_windows
        else PROJECT_ROOT / "scripts" / "start-prod.sh"
    )
    assert launcher_script.is_file(), f"缺少启动脚本: {launcher_script}"

    already_up = False
    with httpx.Client(trust_env=False, timeout=1.5) as http:
        try:
            resp = http.get("http://127.0.0.1:8765/health")
            already_up = resp.status_code == 200
        except Exception:
            already_up = False

    spawned_proc: subprocess.Popen[bytes] | None = None
    try:
        if not already_up:
            if is_windows:
                spawned_proc = subprocess.Popen(
                    ["cmd.exe", "/c", str(launcher_script)],
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
            else:
                spawned_proc = subprocess.Popen(
                    ["/bin/sh", str(launcher_script)],
                    start_new_session=True,
                )

        ready_health = None
        with httpx.Client(trust_env=False, timeout=2.0) as http:
            for _ in range(20):
                try:
                    r_live = http.get("http://127.0.0.1:8765/health")
                    if r_live.status_code == 200:
                        ready_health = r_live.json()
                        r_ui = http.get("http://127.0.0.1:8765/?mode=embedded")
                        assert r_ui.status_code == 200
                        break
                except Exception:
                    pass
                time.sleep(0.5)

        if ready_health is None:
            log_path = PROJECT_ROOT / ".cache" / "backend.log"
            log_tail = (
                log_path.read_text(encoding="utf-8", errors="replace")[-1200:]
                if log_path.is_file()
                else "<无 backend.log>"
            )
            raise AssertionError(
                f"{launcher_script.name} 未能在 10s 内拉起 127.0.0.1:8765 服务。\n"
                f"--- .cache/backend.log ---\n{log_tail}"
            )

        print(f"\n[4/4] {launcher_script.name} 后台静默拉起与 /health 实机探测通过 =>")
        print(json.dumps(ready_health, ensure_ascii=False, indent=2))
    finally:
        if spawned_proc is not None:
            _terminate_spawned(spawned_proc)

    print("\n" + "=" * 72)
    print(" ALL PHASE 3 CHECKS PASSED! 单进程托管、思源插件产物与后台静默自启全部通过验收。")
    print("=" * 72)


if __name__ == "__main__":
    main()
