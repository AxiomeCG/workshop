"""Draws `docs/hardware-preview.png` from the files of `public/kit/hardware`, in a headless Chromium and without a server.

    python cad/kit/hardware/sheet_hardware.py
    python cad/kit/hardware/sheet_hardware.py out.png "only=cup-hinge-35&travel=105"      one part, elsewhere
    python cad/kit/hardware/sheet_hardware.py docs/wall-anchors-preview.png "" anchors.html           the wall anchors

`NODE_MODULES` is where Three.js and the fonts are, if not in the repository. `CHROMIUM` is a browser, if not the one of
Playwright.
"""
import io
import os
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
SITE = "http://hardware.invalid/"
FOLDERS = {"modules": Path(os.environ.get("NODE_MODULES", REPO / "node_modules")), "hardware": REPO / "public/kit/hardware", "page": HERE}
TYPES = {".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".glb": "model/gltf-binary", ".woff2": "font/woff2"}


def serve(route):
    folder, _, path = route.request.url.removeprefix(SITE).split("?")[0].partition("/")
    file = FOLDERS.get(folder, HERE) / path
    if file.is_file():
        route.fulfill(body=file.read_bytes(), content_type=TYPES.get(file.suffix, "application/octet-stream"))
    else:
        route.fulfill(status=404)


def main(out=REPO / "docs/hardware-preview.png", query="", sheet="sheet.html"):
    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"), args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        page = browser.new_page(viewport={"width": 1800, "height": 1200})
        page.on("pageerror", lambda e: problems.append(str(e)))
        page.on("response", lambda r: problems.append(f"{r.status} {r.url}") if r.status >= 400 and "favicon" not in r.url else None)
        page.route(f"{SITE}**", serve)
        page.goto(f"{SITE}page/{sheet}?{query}")
        page.wait_for_function("document.body.dataset.ready", timeout=180_000)
        picture = Image.open(io.BytesIO(page.screenshot(full_page=True))).convert("RGB")
        browser.close()
    assert not problems, problems
    # A palette of 256 colors: a third of the weight, and nothing to see on a sheet of greys.
    picture.quantize(256, dither=Image.Dither.FLOYDSTEINBERG).save(out, optimize=True)
    print(f"{out}  {picture.width} x {picture.height}, {Path(out).stat().st_size / 1000:.0f} kB")


if __name__ == "__main__":
    main(*(f(a) for f, a in zip((Path, str, str), sys.argv[1:])))
