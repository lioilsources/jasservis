"""Reproduce the prefix test with the synthetic PDF only. Requires PyMuPDF."""
from hashlib import sha256
from pathlib import Path
from subprocess import check_output

import pymupdf


def inspect(data):
    with pymupdf.open(stream=data, filetype="pdf") as doc:
        page = doc[0]
        pix = page.get_pixmap()
        return doc.is_repaired, page.get_text(), (pix.width, pix.height, sha256(pix.samples).hexdigest())


if __name__ == "__main__":
    data = check_output([
        "node", "--input-type=module", "-e",
        "import {example} from './lab-example.mjs';process.stdout.write(example(2097152))",
    ], cwd=Path(__file__).resolve().parent)
    repaired, text, pixels = inspect(data)
    if repaired or len(data) != 2097152 or not text.strip():
        raise ValueError("Chybný vzor")
    print("PyMuPDF", pymupdf.VersionBind, "SHA-256 pixelů strany 1", pixels[-1])
    for n in (65536, 196608):
        prefix = data[:n]
        fixed, partial_text, partial_pixels = inspect(prefix)
        print(n, "bajtů, oprava", fixed, "stejný text", partial_text == text,
              "shodné vykreslení", partial_pixels == pixels, "EOF", b"%%EOF" in prefix)
