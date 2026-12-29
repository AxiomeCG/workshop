"""Draws `docs/cabinet-preview.png` from the files of `public/demos/cabinet`, as the sheet of the hardware does.

    python cad/cabinet/sheet_cabinet.py [out.png]

`NODE_MODULES` and `CHROMIUM` are those of `cad/kit/hardware/sheet_hardware.py`.
"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "cad/kit/hardware"))

import sheet_hardware  # noqa: E402

if __name__ == "__main__":
    sheet_hardware.FOLDERS.update(page=HERE, cabinet=REPO / "public/demos/cabinet")
    sheet_hardware.main(Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "docs/cabinet-preview.png")
