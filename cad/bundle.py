"""Splits the GLB saved by ClassCAD into one GLB per part and writes assembly.json.

Usage: python cad/bundle.py   (needs numpy and trimesh)
"""
import json
from pathlib import Path

import numpy as np
import trimesh

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "public/demos/nightstand"

# mm3, read in ClassCAD with v1.assembly.calculateMassProperties on each part template
VOLUME = {
    "bottom-panel": 2721600.0, "side-panel": 2358720.0, "mid-shelf": 2363904.0, "back-panel": 838656.0,
    "top-panel": 2719849.5, "leg": 75764.0136, "drawer-front": 1069265.5571, "drawer-side": 604500.0,
    "drawer-back": 592200.0, "drawer-bottom": 582330.0,
}


def ply(mm, color, cost):
    return dict(name=f"Birch plywood {mm} mm", color=color, roughness=0.62, metalness=0, densityKgM3=680,
                youngsModulusMPa=9500, yieldStrengthMPa=38, unitCostEur=cost)


MATERIALS = {
    "birch-ply-18": ply(18, "#debe8c", 48), "birch-ply-15": ply(15, "#d4b280", 42), "birch-ply-6": ply(6, "#d4b280", 22),
    "oak-solid": dict(name="Solid oak", color="#a67646", roughness=0.55, metalness=0, densityKgM3=720,
                      youngsModulusMPa=11000, yieldStrengthMPa=45, unitCostEur=5),
}

LEG = "Tapered 34 to 22 mm along an axis splayed 8 degrees, cut level at the floor and under the panel."
SLIDE = "12.5 mm slide clearance to the carcass side."
# id: name, template, material, centre (m), explode, insert, notes
PARTS = {
    "leg-fl": ("Front left leg", "leg", "oak-solid", (-.168, .06, .138), (0, 0, 0), (0, 0, 0), LEG),
    "leg-fr": ("Front right leg", "leg", "oak-solid", (.168, .06, .138), (0, 0, 0), (0, 0, 0), LEG),
    "leg-bl": ("Back left leg", "leg", "oak-solid", (-.168, .06, -.138), (0, 0, 0), (0, 0, 0), LEG),
    "leg-br": ("Back right leg", "leg", "oak-solid", (.168, .06, -.138), (0, 0, 0), (0, 0, 0), LEG),
    "bottom-panel": ("Bottom panel", "bottom-panel", "birch-ply-18", (0, .129, 0), (0, .06, 0), (0, .2, 0),
                     "Carries the legs and both sides."),
    "side-left": ("Left side", "side-panel", "birch-ply-18", (-.201, .32, 0), (-.18, .12, 0), (0, .2, 0),
                  "Butt joint with dowels. No groove: the 384 mm back fills the inner width exactly."),
    "side-right": ("Right side", "side-panel", "birch-ply-18", (.201, .32, 0), (.18, .12, 0), (0, .2, 0),
                   "Butt joint with dowels. No groove: the 384 mm back fills the inner width exactly."),
    "mid-shelf": ("Middle shelf", "mid-shelf", "birch-ply-18", (0, .327, .003), (0, .12, 0), (0, 0, .4),
                  "Set back 6 mm from the front edges. Leaves a 180 mm open niche."),
    "back-panel": ("Back panel", "back-panel", "birch-ply-6", (0, .32, -.171), (0, .12, -.2), (0, 0, -.2),
                   "Between the sides, 6 mm in from the rear edges."),
    "top-panel": ("Top panel", "top-panel", "birch-ply-18", (0, .511, 0), (0, .3, 0), (0, .2, 0),
                  "Upper edges chamfered 1.5 mm."),
    "drawer-left": ("Drawer left side", "drawer-side", "birch-ply-15", (-.172, .417, .007), (-.06, .14, .36), (0, 0, .42), SLIDE),
    "drawer-right": ("Drawer right side", "drawer-side", "birch-ply-15", (.172, .417, .007), (.06, .14, .36), (0, 0, .42), SLIDE),
    "drawer-back": ("Drawer back", "drawer-back", "birch-ply-15", (0, .422, -.1405), (0, .14, .3), (0, 0, .42),
                    "Stands behind the drawer bottom."),
    "drawer-bottom": ("Drawer bottom", "drawer-bottom", "birch-ply-6", (0, .365, .0145), (0, .14, .42), (0, 0, .5),
                      "Glued between the drawer sides, 10 mm above their lower edges."),
    "drawer-front": ("Drawer front", "drawer-front", "birch-ply-18", (0, .419, .171), (0, .14, .56), (0, 0, .25),
                     "Half-moon finger pull 110 × 28 mm. 2 mm gap on every side."),
}
DRAWER = [p for p in PARTS if p.startswith("drawer")]
LEGS = [p for p in PARTS if p.startswith("leg")]


def step(n, title, ids, text, fasteners, tip=None):
    return dict(step=n, title=title, description=text, partIds=ids, fasteners=fasteners, **({"tip": tip} if tip else {}))


STEPS = [
    step(1, "Fit the bottom panel on the legs", ["bottom-panel", *LEGS],
         "Lower the bottom panel onto the four oak legs, feet pointing outwards, and screw down through the panel.",
         "8 × wood screw 4 × 40 mm, wood glue", "Drill 3 mm pilot holes so the oak does not split."),
    step(2, "Raise the sides", ["side-left", "side-right"],
         "Glue the dowels and press both sides straight down onto the bottom panel.", "6 × dowel 8 × 40 mm, wood glue"),
    step(3, "Slide in the middle shelf", ["mid-shelf"],
         "Slide the shelf in from the front until it sits 6 mm behind the front edges, then screw it through the sides.",
         "6 × wood screw 4 × 40 mm, wood glue", "Two 180 mm spacer blocks hold the niche height."),
    step(4, "Close the back", ["back-panel"],
         "Push the back panel in from behind until it touches the shelf. Glue its edges and screw it to the shelf.",
         "3 × wood screw 4 × 40 mm, wood glue", "Both diagonals of the carcass must measure the same."),
    step(5, "Set the top", ["top-panel"], "Lower the top onto the dowels and clamp it until the glue is dry.",
         "6 × dowel 8 × 40 mm, wood glue"),
    step(6, "Build the drawer box", ["drawer-left", "drawer-right", "drawer-back", "drawer-bottom"],
         "Join the back and the bottom between the two drawer sides, then run the box into its opening from the front.",
         "4 × wood screw 4 × 40 mm, wood glue", "Fit the slides to the carcass sides first."),
    step(7, "Mount the front and hang the drawer", ["drawer-front"],
         "Dowel the front to the drawer sides, centre it with a 2 mm gap all around, and clip the drawer onto its slides.",
         "1 pair of 300 mm slides, 4 × dowel 8 × 40 mm, wood glue", "2 mm cards make good spacers."),
]


def bom(category, name, spec, qty, unit, cost, ids=None):
    return dict(category=category, name=name, spec=spec, qty=qty, unit=unit, estCostEur=cost, **({"partIds": ids} if ids else {}))


# Costs are line totals in euros. They are estimates, not quotes.
BOM = [
    bom("panel", "Top and bottom panels", "Birch plywood 18 mm, 420 × 360 mm", 2, "pcs", 14.5, ["top-panel", "bottom-panel"]),
    bom("panel", "Sides", "Birch plywood 18 mm, 364 × 360 mm", 2, "pcs", 12.6, ["side-left", "side-right"]),
    bom("panel", "Middle shelf", "Birch plywood 18 mm, 384 × 342 mm", 1, "pcs", 6.3, ["mid-shelf"]),
    bom("panel", "Drawer front", "Birch plywood 18 mm, 380 × 162 mm", 1, "pcs", 3.0, ["drawer-front"]),
    bom("panel", "Drawer sides", "Birch plywood 15 mm, 310 × 130 mm", 2, "pcs", 3.4, ["drawer-left", "drawer-right"]),
    bom("panel", "Drawer back", "Birch plywood 15 mm, 329 × 120 mm", 1, "pcs", 1.7, ["drawer-back"]),
    bom("panel", "Back panel", "Birch plywood 6 mm, 384 × 364 mm", 1, "pcs", 3.1, ["back-panel"]),
    bom("panel", "Drawer bottom", "Birch plywood 6 mm, 329 × 295 mm", 1, "pcs", 2.1, ["drawer-bottom"]),
    bom("panel", "Tapered legs", "Solid oak, 120 mm high, 34 to 22 mm", 4, "pcs", 20.0, LEGS),
    bom("hardware", "Drawer slides", "300 mm, side mounted, 12.5 mm per side", 1, "pair", 11.9),
    bom("hardware", "Dowels", "Beech, 8 × 40 mm", 16, "pcs", 1.6),
    bom("hardware", "Wood screws", "4 × 40 mm", 21, "pcs", 2.1),
    bom("finish", "Wood glue", "PVA D3", 100, "ml", 2.2),
    bom("finish", "Hardwax oil", "Matte, clear", 125, "ml", 9.5),
]


def zone(id_, name, part, y, z, width):
    return dict(id=id_, name=name, partId=part, surfaceCenterM=[0, y, z], spanMm=384, widthMm=width, thicknessMm=18,
                supportType="simply-supported")


def main():
    scene = trimesh.load(HERE / "nightstand.native.glb")
    placed = []
    for node in scene.graph.nodes_geometry:
        matrix, geometry = scene.graph[node]
        mesh = scene.geometry[geometry].copy()
        mesh.apply_transform(matrix)
        placed.append(mesh)

    (OUT / "parts").mkdir(parents=True, exist_ok=True)
    parts = []
    for id_, (name, template, material, centre, explode, insert, notes) in PARTS.items():
        source = min(placed, key=lambda m: np.linalg.norm(m.bounds.mean(axis=0) - centre))
        assert np.linalg.norm(source.bounds.mean(axis=0) - centre) < 1e-3, id_
        # No normals: shared corners keep the mesh watertight, viewers shade it flat.
        mesh = trimesh.Trimesh(source.vertices.round(9), source.faces, process=False)
        mesh.merge_vertices()
        mesh.visual = trimesh.visual.TextureVisuals(material=source.visual.material)
        (OUT / f"parts/{id_}.glb").write_bytes(trimesh.Scene({id_: mesh}).export(file_type="glb", include_normals=False))
        volume = VOLUME[template]
        parts.append(dict(
            id=id_, name=name, group="drawer" if id_ in DRAWER else "carcass", materialId=material, file=f"parts/{id_}.glb",
            dimensionsMm=dict(zip("xyz", (mesh.extents * 1000).round(1).tolist())), volumeCm3=round(volume / 1000, 3),
            massKg=round(volume * 1e-9 * MATERIALS[material]["densityKgM3"], 4),
            assembledCenterM=(mesh.bounds.mean(axis=0).round(5) + 0.0).tolist(), explodeOffsetM=list(explode), insertOffsetM=list(insert), notes=notes))

    manifest = dict(
        schemaVersion="1.0", id="nightstand", name="Scandinavian Nightstand", subtitle="Birch plywood, one open niche, one sliding drawer",
        source=dict(engine="classcad", sessionHint="Rebuild with cad/nightstand.classcad.js in an empty ClassCAD drawing."),
        units=dict(mesh="meters-yup", dimensions="mm"), boundsMm=dict(width=420, depth=360, height=520), materials=MATERIALS, parts=parts,
        joints=[dict(id="drawer-slide", name="Drawer slide", type="slider", classcadConstraint="v1.assembly.slider", partIds=DRAWER,
                     axis=[0, 0, 1], minM=0, maxM=0.24, defaultM=0)],
        loadZones=[zone("top-load", "Top panel", "top-panel", .52, 0, 360), zone("shelf-load", "Middle shelf", "mid-shelf", .336, .003, 342)],
        steps=STEPS, bom=BOM)
    # The timeline is written by hand or by an agent, not by the CAD: a new export keeps it.
    previous = OUT / "assembly.json"
    if previous.exists() and "timeline" in (old := json.loads(previous.read_text(encoding="utf-8"))):
        manifest["timeline"] = old["timeline"]
    previous.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
