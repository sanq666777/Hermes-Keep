"""Remove standard watermark drawing blocks from a PDF without changing its content.

Usage: python remove_pdf_watermark.py INPUT.pdf OUTPUT.pdf
Requires: pymupdf (pip install pymupdf)

The regex targets the common pattern emitted by browser/Skia PDF printers:
  /Artifact <</Subtype/Watermark/...>>BDC
  q /KSPE<n> gs ... cm /KSPX<n> Do Q
  EMC
An assertion failure means the watermark uses a different structure — inspect
page.get_contents() and doc.xref_object() manually instead of loosening the regex.
"""

import re
import sys

import pymupdf

WATERMARK_BLOCK = re.compile(
    rb"/Artifact\s*<</Subtype/Watermark[^>]*>>\s*BDC\s*"
    rb"q\s*/KSPE\d+\s+gs\s*\n[^\n]*\n/KSPX\d+\s+Do\s*Q\s*EMC\s*"
)


def main(src: str, dst: str) -> None:
    doc = pymupdf.open(src)
    before_text = [page.get_text() for page in doc]
    before_imgs = [len(page.get_images(full=True)) for page in doc]

    for i, page in enumerate(doc):
        contents = page.get_contents()
        assert len(contents) == 1, (
            f"page {i + 1}: expected one content stream, got {contents}"
        )
        xref = contents[0]
        old = doc.xref_stream(xref)
        new, hits = WATERMARK_BLOCK.subn(b"", old)
        assert hits == 1, f"page {i + 1}: expected 1 watermark block, found {hits}"
        doc.update_stream(xref, new)

    doc.save(dst, garbage=3, deflate=True)
    doc.close()

    check = pymupdf.open(dst)
    assert check.page_count == len(before_text), "page count changed"
    for i, page in enumerate(check):
        assert page.get_text() == before_text[i], f"page {i + 1}: text changed"
        assert (
            len(page.get_images(full=True)) == before_imgs[i]
        ), f"page {i + 1}: images changed"
        assert (
            b"Watermark" not in page.read_contents()
        ), f"page {i + 1}: watermark marker remains"

    print(
        f"OK: {len(before_text)} pages, text and images unchanged, "
        f"watermark blocks removed -> {dst}"
    )


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
