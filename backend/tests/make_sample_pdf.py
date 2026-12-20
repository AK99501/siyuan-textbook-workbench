"""Generate a deterministic 3-page math PDF with TOC and chained internal hyperref links."""
from __future__ import annotations

from pathlib import Path
import pymupdf


def generate_demo_math_pdf(out_path: Path) -> Path:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open()

    # Page 1: Definition 2.1
    p1 = doc.new_page(width=595, height=842)
    p1.insert_text((65, 80), "Chapter 2. Inner Product Spaces", fontsize=18)
    def_y = 210.0
    p1.draw_rect(pymupdf.Rect(60, def_y - 12, 535, def_y + 92), color=(0.2, 0.4, 0.8), width=0.8)
    p1.insert_text((72, def_y + 8), "Definition 2.1 (Inner Product & Induced Norm).", fontsize=13)
    p1.insert_text(
        (72, def_y + 32),
        "Let V be a real vector space. An inner product <u, v> satisfies linearity,",
        fontsize=11,
    )
    p1.insert_text(
        (72, def_y + 52),
        "symmetry <u, v> = <v, u>, and positive-definiteness <u, u> >= 0.",
        fontsize=11,
    )
    p1.insert_text(
        (72, def_y + 74),
        "The induced norm is defined by ||u|| = sqrt(<u, u>).",
        fontsize=11,
    )

    # Page 2: Formula (3.4) referencing Definition 2.1
    p2 = doc.new_page(width=595, height=842)
    p2.insert_text((65, 80), "Chapter 3. Fundamental Inequalities", fontsize=18)
    eq_y = 260.0
    p2.insert_text(
        (65, eq_y),
        "Theorem 3.1 (Cauchy-Schwarz). Under Definition 2.1, for all u, v in V:",
        fontsize=11.5,
    )
    p2.insert_text(
        (170, eq_y + 38),
        "|<u, v>|  <=  ||u|| * ||v||",
        fontsize=14,
    )
    p2.insert_text((485, eq_y + 38), "(3.4)", fontsize=12)
    p2.insert_text(
        (65, eq_y + 72),
        "Equality holds in (3.4) if and only if u and v are linearly dependent.",
        fontsize=11,
    )

    # Insert nested link on Page 2 ("Definition 2.1" -> Page 1 def_y)
    def_rects_p2 = p2.search_for("Definition 2.1")
    if def_rects_p2:
        p2.insert_link(
            {
                "kind": pymupdf.LINK_GOTO,
                "from": def_rects_p2[0],
                "page": 0,
                "to": pymupdf.Point(65, def_y),
            }
        )

    # Page 3: Main reading page citing (3.4) and Definition 2.1
    p3 = doc.new_page(width=595, height=842)
    p3.insert_text((65, 80), "3.2 Proof of Triangle Inequality (Main Reading Page)", fontsize=16)
    p3.insert_text(
        (65, 145),
        "Consider any u, v in V. Expanding ||u + v||^2 via Eq. (3.4) and Definition 2.1:",
        fontsize=11.5,
    )
    p3.insert_text(
        (125, 188),
        "||u + v||^2 = ||u||^2 + 2<u, v> + ||v||^2 <= (||u|| + ||v||)^2.",
        fontsize=12.5,
    )
    p3.insert_text(
        (65, 232),
        "Click (3.4) above: the main view stays on Page 3 while Formula (3.4) opens on the right!",
        fontsize=10.5,
    )

    eq_rects_p3 = p3.search_for("(3.4)")
    if eq_rects_p3:
        p3.insert_link(
            {
                "kind": pymupdf.LINK_GOTO,
                "from": eq_rects_p3[0],
                "page": 1,
                "to": pymupdf.Point(65, eq_y),
            }
        )

    def_rects_p3 = p3.search_for("Definition 2.1")
    if def_rects_p3:
        p3.insert_link(
            {
                "kind": pymupdf.LINK_GOTO,
                "from": def_rects_p3[0],
                "page": 0,
                "to": pymupdf.Point(65, def_y),
            }
        )

    doc.set_toc(
        [
            [1, "Chapter 2. Inner Product Spaces", 1, {"kind": pymupdf.LINK_GOTO, "page": 0, "to": pymupdf.Point(65, 80)}],
            [2, "Definition 2.1 (Inner Product)", 1, {"kind": pymupdf.LINK_GOTO, "page": 0, "to": pymupdf.Point(65, def_y)}],
            [1, "Chapter 3. Fundamental Inequalities", 2, {"kind": pymupdf.LINK_GOTO, "page": 1, "to": pymupdf.Point(65, 80)}],
            [2, "3.2 Proof of Triangle Inequality", 3, {"kind": pymupdf.LINK_GOTO, "page": 2, "to": pymupdf.Point(65, 80)}],
        ]
    )
    doc.set_metadata({"title": "Demo Nonlinear Math Textbook (hyperref)"})
    doc.save(out_path)
    doc.close()
    return out_path


if __name__ == "__main__":
    sample_file = Path(__file__).resolve().parents[2] / "data" / "samples" / "demo-math-hyperref.pdf"
    created = generate_demo_math_pdf(sample_file)
    print(f"Generated sample PDF: {created}")
