# Workshop

Open-source **Build it**, **Try it**, and **Inspect** layer on top of [ClassCAD](https://classcad.ch/).

Bring any parametric CAD assembly — from a live ClassCAD session (`?invite=...`) or an exported `assembly.json` + GLB bundle — into an interactive 3D browser workshop:

- **Build it** — Animated IKEA-style step-by-step assembly guide, interactive explode view (`0–100%`), part dimensions, and exportable BOM (CSV). A **timeline** plays the whole build in 3D, `Stock → Cut → Prep → Assemble`, with full-size tools (`src/kit/`) that saw, drill, sand, glue and clamp at the exact place. **Prep & Cuts** plans the boards and bars to buy in a French, US, UK or German store: 2D panel nesting and 1D cuts with a 3 mm kerf, linked to the 3D view, with a printable cut sheet. When the pieces of a thin board fit on a thicker one you already buy, it offers to **save a sheet**, and cuts what goes between them shorter so that the outside size stays the same.
- **Try it** — Real-time physics sandbox (Three.js + [Box3D](https://github.com/erincatto/box3d) by Erin Catto, through [`box3d-wasm`](https://github.com/monteslu/box3d-wasm)): test gravity, tip stability, live sliding/hinged joints, dropped loads (`5–80 kg`), and real-time structural deflection / bending stress heatmaps. Actions are pinned on the model, `Use it` plays a short demo, and `Room` adds a wall, a lamp and books to scale. A piece that hangs on a wall can be **torn off it**: pick the wall and the load, and see what its anchors hold. The **crowd test** plays a scenario 50 times, each with its own load, place, shove and travel of what slides, and shows which runs fall.
- **Inspect** — Dynamic `X / Y / Z` section planes, part picker with exact CAD dimensions, volume, mass, and material properties, plus live ClassCAD session connection via `@classcad/client` & `@classcad/react`.

The header switches between five projects: a nightstand from ClassCAD, a wall cabinet with a door, a stool of birch and oak, a case for a 3D printer, and an engraved box for a laser cutter.

## Open Assembly Contract

Any CAD tool (ClassCAD, CadQuery, FreeCAD) can target Workshop by emitting a folder containing `assembly.json` (conforming to [`spec/assembly-schema.json`](spec/assembly-schema.json)) and one `.glb` mesh per part in `parts/`.

### Staging the build

An optional `timeline` lets an agent direct the 3D build. Without it, or for the phases it leaves out, Workshop makes one from the cut plan, the part notes and the steps.

```json
"timeline": [
  { "phase": "prep", "title": "Drill the sides", "operations": [
    { "kind": "drill", "toolId": "drill-driver", "partId": "side-left", "atLocalM": [0, -0.182, 0.13],
      "normal": [0, -1, 0], "diameterMm": 8, "depthMm": 29, "callout": "Dowels, bottom edge" }
  ] }
]
```

- `atLocalM` is in meters from the `assembledCenterM` of the part, along the axes of the assembled model. `normal` points out of the wood, to where the tool comes from.
- A manifest is refused when a hole starts off its part or comes out of a side of it, or when a clamp is not set to the size of what it holds.
- Tools: `circular-saw`, `miter-saw`, `jigsaw`, `drill-driver`, `hole-saw`, `orbital-sander`, `bar-clamp`, `wood-glue`, `mallet`, `hex-key`, `screwdriver`; `tape-measure` comes with `layout-stock`.

### 3D printing

`"manufacturing": "fdm-print"` with a `printSpec` replaces the boards and the saws by the plate of the printer and the layers, `Print bed → Print layers → Assemble`, and offers a binary STL (millimeters, Z up) of every part that is not in the group `hardware`. Without it, a model is `woodwork`.

```json
"manufacturing": "fdm-print",
"printSpec": { "printer": "bambu-a1", "filament": "PLA Crystal", "grams": 18, "printMinutes": 52, "layerHeightMm": 0.2, "supports": false }
```

### Laser cutting

`"manufacturing": "laser-cut"` with a `laserSpec` lays every part on the bed of a laser, `Laser bed → Engrave & cut → Assemble`, and offers an SVG in real millimeters for LightBurn or xTool Creative Space. Its layers are `engrave-raster` (`#000000`), `engrave-score` (`#0000FF`) and `cut` (`#FF0000`).

```json
"manufacturing": "laser-cut",
"laserSpec": { "machine": "xtool-s1", "bedMm": [498, 319], "material": "Birch plywood", "thicknessMm": 3, "kerfMm": 0.15,
  "powerCutPct": 100, "speedCutMmS": 10, "powerEngravePct": 30, "speedEngraveMmS": 120, "estMinutes": 9,
  "paths": [ { "partId": "front", "xMm": 8, "yMm": 8, "wMm": 200, "hMm": 82,
    "fingerJoints": [ { "edge": "bottom", "count": 6, "depthMm": 3, "insetMm": 3 } ],
    "engravings": [ { "kind": "lines", "linesMm": [ [[20, 40], [180, 40]] ] } ] } ] }
```

- Two panels that meet share an edge: one has `count` tabs, the other `"start": "gap"` and one tab less, both with the same `insetMm`.
- A manifest is refused when a panel is off the bed, over another one, or of another size than its part. The outlines are nominal: set the kerf in the software of your laser.

### Hinges and hardware

A joint slides or turns. A `revolute` one has a pin and its angles in degrees (`minM`, `maxM` and `defaultM` in radians are read too):

```json
"joints": [ { "id": "lid-hinge", "name": "Lid", "type": "revolute", "classcadConstraint": "v1.assembly.revolute", "partIds": ["lid"],
  "axis": [-1, 0, 0], "pivotM": [0, 0.085, -0.07], "minDeg": 0, "maxDeg": 105 } ],
"hardware": [ { "id": "hinge-left", "kind": "butt-hinge-40", "name": "Brass hinge", "positionM": [-0.06, 0.085, -0.07],
  "rotationDeg": [90, 180, 0], "restDeg": 90, "attachToPartId": "back", "jointId": "lid-hinge", "step": 5 } ]
```

- Kinds: `drawer-slide-300`, `cup-hinge-35`, `butt-hinge-40`, `dowel-8x40`, `wood-screw-4x40`, `cam-lock-15`, `corner-bracket-30`, `threaded-insert-m4`, `magnet-8x3`, `wood-wedge-key`, `drawbore-peg`, and for a wall `molly-anchor-m5`, `fischer-duopower-8`, `lag-bolt-stud`, `molly-setting-tool`. The schema gives the frame of each.
- Slides run out and hinges turn with their joint. All of it is scenery: its weight is not in the physics.
- `kit/hardware/manifest.json` may list GLB files, `kit/hardware/<kind>.glb`. Without them, Workshop draws its own.

### On a wall

```json
"wallMount": { "anchorsM": [[-0.14, 0.46, -0.16], [0.14, 0.46, -0.16]], "bottomEdgeY": 0, "wallZ": -0.16, "defaultWall": "placo-ba13" }
```

**Build it** then ends with `Fix to the wall`: the wall cut open, the hole, the anchor that opens, the piece on its screws. **Try it** hangs the piece at 1.15 m, and its anchors come out when they carry too much. The wall also sets what to buy.

The user chooses the wall, one of its three anchors (the middle one at first), and 2, 3 or 4 of them, spread evenly between the outer two of `anchorsM`. The scenarios of `tryIt` are always played with the middle size and the anchors of the file.

| Wall | Critical spacing | Anchor (hole): pull / shear, each |
| --- | --- | --- |
| `placo-ba13` | 150 mm | Molly M4 (Ø 8): 10 / 20 kg · **M5** (Ø 10): 15 / 25 kg · M6 (Ø 12): 20 / 35 kg |
| `placo-double` | 120 mm | Molly M5 long (Ø 10): 22 / 35 kg · **M6 long** (Ø 12): 30 / 45 kg · M8 long (Ø 14): 38 / 55 kg |
| `hollow-brick` | 120 mm | DuoPower Ø 6: 18 / 25 kg · **Ø 8**: 30 / 45 kg · Ø 10: 42 / 60 kg |
| `concrete` | 80 mm | DuoPower Ø 6: 40 / 55 kg · **Ø 8**: 65 / 85 kg · Ø 10: 95 / 120 kg |
| `wood-studs` | 60 mm | Wood screw Ø 5 × 60 (Ø 3): 50 / 65 kg · **Lag bolt Ø 6 × 70** (Ø 4): 75 / 95 kg · Ø 8 × 80 (Ø 5): 110 / 140 kg |

- The load turns about the bottom edge: `pull = m·g·d / (n·h)` and `shear = m·g / n`, for the `n` anchors at the top, `h` above that edge. An anchor holds while `(pull / R)^1.5 + (shear / R)^1.5 ≤ 1`.
- Closer to each other than the critical spacing, anchors hold less: `R` is multiplied by `0.5 + 0.5 · spacing / critical`.
- What fails is named: `SHEAR FAIL` or `PULL-OUT FAIL` when that one is over its own limit, `COMBINED FAIL` when only both together are.
- These are typical values, to compare walls. They do not replace the data sheet of your anchor, or a look at your wall.

### Using and testing the piece

An optional `tryIt` lets an agent direct **Try it**, and gives the design tests, as code has. `Run checks` runs every scenario in Box3D and in the beam model, and answers `PASS` or `FAIL at t = 0.65 s: maxTiltDeg 31.4° > 12°`.

```json
"tryIt": { "environment": "grid", "scenarios": [
  { "id": "side-bump", "name": "Side bump", "description": "A shove on the side, with 30 kg on the top.",
    "actor": { "assetId": "workshop-dummy", "clip": "Push", "anchorM": [-0.7, 0, 0], "rotationYDeg": 90 },
    "actions": [ { "atS": 0.2, "kind": "set-load", "loadKg": 30 }, { "atS": 2.1, "kind": "push", "multiplier": 4 } ],
    "assertions": [ { "metric": "maxTiltDeg", "op": "<=", "value": 12, "label": "Tilt after the shove" } ] }
] }
```

- Actors: `workshop-dummy` (1.75 m: `Idle`, `Sit`, `Reach`, `Push`) and `workshop-hand` (0.185 m: `Open`, `Grasp`, `Pinch`, `SidePinch`, `Push`). Use `scale` for another size, and `followJointId` to go along with a drawer. They are scenery: only the actions move the piece.
- Actions: `open-joint` (a hinge may stop at `toDeg`), `close-joint`, `set-load`, `push`, `actor-clip`, `set-wall`. Metrics: `maxTiltDeg`, `remainsStanding`, `safetyFactor`, `maxDeflectionMm`, `wallAnchorSafety`. An assertion with a `wall` is only measured on that one.
- `kit/manifest.json` may list GLB files for the actors and the tools (`kit/actors/`, `kit/tools/`). Without them, Workshop draws its own.

### Checking a model in CI

```sh
pnpm check:model path/to/assembly.json
```

It reads the manifest and its meshes, runs every scenario in Box3D, prints what was measured, and exits with `1` when a scenario fails or the model cannot be read.

### Joinery tiers

**Build it** offers four ways to hold the panels of a woodwork model together: `01 Easy` (screws and brackets), `02 Flat-pack` (Minifix cams, half a turn), `03 Joiner` (dowels and glue) and `04 Japanese` (oak tenons, wedge keys and pegs). Workshop finds the joints from the dowels and the screws in `hardware`, and gives each tier its own hardware, holes, tools, steps and bill of materials. The boards and the physics stay the same. A door keeps its steel hinges in every tier.

### In your room (AR)

`View in room (AR)` makes a USDZ of the model at full size, with its drawers and doors as they stand. An iPhone opens it in AR Quick Look; any other device downloads it.

### For agents: preview server and MCP

```sh
pnpm build && pnpm workshop:serve   # http://127.0.0.1:9099, this machine only
pnpm workshop:mcp                   # MCP server on stdin / stdout
```

- `workshop_publish` `{ sourceDir, slug }` checks a model, copies it to `WORKSHOP_BUILDS_DIR/<slug>` (default: `builds/`) and gives its address, `http://127.0.0.1:9099/?build=<slug>`.
- `workshop_check` `{ manifestPath }` runs the scenarios in Box3D. `workshop_list` lists the builds.
- Nothing outside of the folder of the model is read, also through a link.

## License

MIT — © 2026 Adam Naili
