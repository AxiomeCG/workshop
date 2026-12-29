"""Draws `docs/kit-preview.png` from the files of `public/kit`: `sheet.html` in a headless Chromium, without a server.

    python cad/kit/sheet.py

`NODE_MODULES` is where Three.js and the fonts are, if not in the repository. `CHROMIUM` is a browser, if not the one of
Playwright.
"""
import io
import os
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
OUT = REPO / "docs/kit-preview.png"
SITE = "http://kit.invalid/"
FOLDERS = {"modules": Path(os.environ.get("NODE_MODULES", REPO / "node_modules")), "kit": REPO / "public/kit", "page": HERE}
TYPES = {".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".glb": "model/gltf-binary", ".woff2": "font/woff2"}


def serve(route):
    folder, _, path = route.request.url.removeprefix(SITE).split("?")[0].partition("/")
    file = FOLDERS.get(folder, HERE) / path
    if file.is_file():
        route.fulfill(body=file.read_bytes(), content_type=TYPES.get(file.suffix, "application/octet-stream"))
    else:
        route.fulfill(status=404)


def main():
    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"), args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        page = browser.new_page(viewport={"width": 2000, "height": 1200})
        page.on("pageerror", lambda e: problems.append(str(e)))
        page.on("response", lambda r: problems.append(f"{r.status} {r.url}") if r.status >= 400 and "favicon" not in r.url else None)
        page.route(f"{SITE}**", serve)
        page.goto(f"{SITE}page/sheet.html")
        page.wait_for_function("document.body.dataset.ready || window.failed", timeout=180_000)
        picture = Image.open(io.BytesIO(page.screenshot(full_page=True))).convert("RGB")
        browser.close()
    assert not problems, problems
    picture.save(OUT, optimize=True)
    print(f"{OUT.relative_to(REPO)}  {picture.width} x {picture.height}, {OUT.stat().st_size / 1000:.0f} kB")


if __name__ == "__main__":
    main()
