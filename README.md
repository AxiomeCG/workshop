# Workshop

Open-source **Build it**, **Try it**, and **Inspect** layer on top of [ClassCAD](https://classcad.ch/).

Bring any parametric CAD assembly — from a live ClassCAD session (`?invite=...`) or an exported `assembly.json` + GLB bundle — into an interactive 3D browser workshop:

- **Build it** — Animated IKEA-style step-by-step assembly guide, interactive explode view (`0–100%`), part dimensions, and exportable BOM (CSV). A **timeline** plays the whole build in 3D, `Stock → Cut → Prep → Assemble`, with full-size tools (`src/kit/`) that saw, drill, sand, glue and clamp at the exact place. **Prep & Cuts** plans the boards and bars to buy in a French, US, UK or German store: 2D panel nesting and 1D cuts with a 3 mm kerf, linked to the 3D view, with a printable cut sheet. When the pieces of a thin board fit on a thicker one you already buy, it offers to **save a sheet**, and cuts what goes between them shorter so that the outside size stays the same.
- **Try it** — Real-time physics sandbox (Three.js + [Box3D](https://github.com/erincatto/box3d) by Erin Catto, through [`box3d-wasm`](https://github.com/monteslu/box3d-wasm)): test gravity, tip stability, live sliding/hinged joints, dropped loads (`5–80 kg`), and real-time structural deflection / bending stress heatmaps. Actions are pinned on the model, `Use it` plays a short demo, and `Room` adds a wall, a lamp and books to scale. A model with lamps gets a **light test**: a dark room, lamps on or off, and walls that shine by how thick they are. A piece that hangs on a wall can be **torn off it**: pick the wall and the load, and see what its anchors hold. The **crowd test** plays a scenario 50 times, each with its own load, place, shove and travel of what slides, and shows which runs fall.
- **Inspect** — Dynamic `X / Y / Z` section planes, part picker with exact CAD dimensions, volume, mass, and material properties, plus live ClassCAD session connection via `@classcad/client` & `@classcad/react`.

- **A place for Try it** — An object is tried where it is used: a night light on the bedside table of a child's room, then on a narrow shelf. The place is described in the data, with things that are solid and what happens there, and an agent changes it while the page is open. See [`docs/places.md`](docs/places.md).
- **Scene** — A free 3D scene described in one `scene.json`: a room, things made of simple shapes, meshes or a model, lights, events in time and what is expected of them, played in Box3D. No code and nothing to build. What is worth it is kept in a library with its versions, and used again in other scenes. See [`docs/scenes.md`](docs/scenes.md).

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

`"manufacturing": "fdm-print"` with a `printSpec` replaces the boards and the saws by the plates of the printer and the layers, `Print bed → Print layers → Assemble`, and offers a binary STL (millimeters, Z up, as it lies on the plate) of every part that is not in the group `hardware`. Without it, a model is `woodwork`.

```json
"manufacturing": "fdm-print",
"printSpec": { "printer": "bambu-a1", "filament": "PLA Crystal", "grams": 18, "printMinutes": 52, "layerHeightMm": 0.2, "supports": false }
```

The parts go on as many plates as it takes, 5 mm from each other and from the edge, one material on each. A part that needs more room has a plate of its own, up to the edge, and is turned as it takes to fit: straight along one of its sides, or across the plate. None is ever over the edge: one that is too large or too tall is named with its size and the limit, in the panel and by `check:model`. Workshop picks the side each part lies on, with the largest flat face and the least overhang. A part may give its own, and its plate:

```json
{ "id": "cup", "name": "Cup", "print": { "down": [0, 1, 0], "plate": 1 } }
```

- `down` points out of the face that lies on the plate, in the assembled model: `[0, 1, 0]` prints upside down.
- Parts with the same `plate` share it, also in several materials. Those that find no room there go on another one, and Workshop says so.
- Printers: `bambu-a1` (also P1, P2S and X1, 256 × 256 × 256 mm), `bambu-x2d` and `bambu-p3c` (256 × 256 × 260 mm), `prusa-mk4` (250 × 210 × 220 mm), `prusa-core-one` (250 × 220 × 270 mm), `prusa-mini` (180 × 180 × 180 mm).
- The layout is a proposal: the supports, the brim and the purge tower of your slicer may need more room.

**Before you print**, Workshop reads the meshes and lists what may go wrong: a mesh with a hole, a face with nothing under it, a wall thinner than the nozzle, and above all parts that do not go together. Each notice shows its place on the part, says what to do, and where each number comes from. What two parts are meant to do is for you to say:

```json
"fits": [
  { "id": "tube-in-case", "partIds": ["tube", "case"], "kind": "free" },
  { "id": "lever-on-latch", "partIds": ["lever", "latch"], "kind": "touch" }
],
"space": { "name": "Cutlery drawer", "sizeMm": { "width": 300, "depth": 450, "height": 62 } }
```

- `kind` is `press`, `snug`, `slide`, `free` or `touch`. The answer is `overlap`, `too-tight`, `good`, `too-loose` or `out-of-reach`. Two parts that are near each other without a fit are named as not checked.
- The gaps depend on the printer. Print the coupon, measure it, and type what you read: the answers follow.
- A test piece is a small cube out of a part, or out of both parts of a fit, closed again and ready to print: try the clip before the whole box.
- It reads shapes, and never says that a print will come out well. [`docs/print-checks.md`](docs/print-checks.md) has every check with its limit, and what it does not see.

A whole model of one printed part, ready to publish. `parts/egg-cup.glb` is in meters, Y up, as the part stands: 5 cm wide, with its foot at Y = 0.

```json
{
  "schemaVersion": "1.0", "id": "egg-cup", "name": "Egg cup",
  "units": { "mesh": "meters-yup", "dimensions": "mm" },
  "boundsMm": { "width": 50, "depth": 50, "height": 45 },
  "manufacturing": "fdm-print",
  "printSpec": { "printer": "bambu-a1", "filament": "PLA", "grams": 40, "printMinutes": 90, "layerHeightMm": 0.2, "supports": false },
  "materials": { "pla": { "name": "PLA", "color": "#E8E2D4", "roughness": 0.6, "metalness": 0, "densityKgM3": 1240, "youngsModulusMPa": 2400, "yieldStrengthMPa": 40 } },
  "parts": [
    { "id": "cup", "name": "Cup", "file": "parts/egg-cup.glb", "materialId": "pla", "group": "carcass", "dimensionsMm": { "x": 50, "y": 45, "z": 50 },
      "volumeCm3": 32, "massKg": 0.04, "assembledCenterM": [0, 0.0225, 0], "explodeOffsetM": [0, 0, 0], "insertOffsetM": [0, 0.05, 0] }
  ],
  "joints": [], "loadZones": [],
  "steps": [{ "step": 1, "title": "Take it off the plate", "description": "Nothing to assemble.", "partIds": ["cup"] }],
  "bom": [],
  "tryIt": {
    "environment": {
      "name": "Breakfast table", "why": "Assumed: next to a mug, on a kitchen table.",
      "room": { "sizeM": [3, 2.4, 3], "walls": { "back": "#E4E0D3" }, "floor": "#9A8F80" },
      "items": [
        { "id": "table", "name": "Table", "body": "fixed", "shapes": [{ "box": [1.2, 0.04, 0.8], "atM": [0, 0.72, 0], "color": "#C99A68" }] },
        { "id": "mug", "name": "Mug", "body": "free", "massKg": 0.35, "atM": [0.15, 0.74, 0], "shapes": [{ "cylinder": [0.04, 0.09], "atM": [0, 0.045, 0], "color": "#4F6D7A" }] }
      ],
      "object": { "on": "table", "atM": [0, 0.74, 0] }
    },
    "scenarios": [
      { "id": "rest", "name": "Left alone", "description": "Nobody touches it.", "actions": [],
        "assertions": [{ "metric": "maxTiltDeg", "op": "<=", "value": 1, "label": "Tilt at rest" }] },
      { "id": "mug", "name": "The mug slides into it", "description": "Somebody pushes the mug aside without looking.", "actions": [], "assertions": [],
        "events": [{ "atS": 0.5, "push": "mug", "impulseNs": [-0.5, 0, 0] }],
        "expect": [{ "item": "object", "check": "stays-on", "on": "table" }, { "item": "object", "check": "stays-upright" }] }
    ]
  }
}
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

### Lamps and light

A model may have up to 4 `lights`, and a material may let light through:

```json
"materials": { "pla-moon": { "name": "PLA, pale yellow", "color": "#F8DD9A", "optics": "not measured", "roughness": 0.6, "metalness": 0,
  "densityKgM3": 1240, "youngsModulusMPa": 2400, "yieldStrengthMPa": 40 } },
"lights": [ { "id": "led", "name": "LED module", "positionM": [0, 0.027, 0], "aim": [0, 1, 0], "kelvin": 2700, "lumens": 40, "partId": "led-module" } ]
```

**Try it** then has `Lights`: a lit or a dark room, each lamp on or off, the intensity, and how much light comes out in each filament and for each wall. A click on one of them shows it in 3D: the view keeps its setting, so a white lamp looks dimmer than a clear one. `Light through the walls` colors them by how much comes through. `workshop_light` gives the same numbers to an agent, and `check:model` prints them.

- `optics` is for a material that lets light through. Without it, a material is opaque and stops the light. It is `"not measured"`, a filament of the library, or your own numbers with their source:

  ```json
  "optics": { "absorptionPerMm": 0.02, "scatteringPerMm": 1, "wavelengthNm": 555, "status": "measured", "source": "Lux meter, printed sample, January 2027" }
  ```
- A model in a plastic that was not measured is shown in natural PLA, and says so. It never gets a number of its own.
- `aim` is the way a lamp looks, as an LED on its board: most of its light goes straight ahead, and none behind. Without it, it shines the same all around, as a bulb.
- `partId` is the part the lamp is in. The lamp moves with it, and it does not stand in its light, unless it lets light through.

The library is `src/model/filaments.ts`:

| Filament | Absorption, µa | Reduced scattering, µs′ | Status |
| --- | --- | --- | --- |
| `pla-natural` | 0.0056 /mm | 0.35 /mm | Extrapolated from prints with 5 % of white or more, at 635 nm ([Scientific Reports 15, 2025](https://www.nature.com/articles/s41598-025-94390-7)). A flat wall of 1 mm lets 79 % through. Clear PLA of [another brand](https://doi.org/10.3390/polym16202862) let 65 to 88 % through, by how it was printed. |
| `pla-white` | 0.1006 /mm | 3.75 /mm | Extrapolated from prints with 20 % of white at most, same source. A flat wall of 2.4 mm lets 5 % through. A milky white PLA of [another brand](https://doi.org/10.15376/biores.18.1.1545-1553) let 30 to 45 % through. |
| `bambu-pla-translucent`, `bambu-pla-basic`, `bambu-pla-matte` | not measured | not measured | |

The thickness is read from the mesh. Each place of a wall lets light through as a flat wall as thick would, and throws some back to every side. The light is followed from place to place until all of it is out or lost. This is why a clear lamp gives most of its light, and a white one so little, and why the share for a whole model is not that of one flat wall. It adds up wherever the lamp is. Which way it is thrown back is left to chance, the same one on every run, and Workshop works out how far off that may be. For one filament and one wall, a result that may be off by more than 1 point is `unsure` and has no number: light bounces for long between pale walls. So is one with more than 2 % of the light missing, because the lamp is in a wall or the mesh has a hole. Workshop says which. Results less than 2 points apart overlap: neither design is clearly brighter. It is an estimate, to compare designs:

- It does not tell the color that comes out: nobody measured these plastics in green and in blue. On screen, it is that of the model.
- The share of light that the walls did not turn says whether the lamp may show through as a bright spot. The view does not draw that spot.
- What is compared are the walls that the lamp shines on directly: a shade all around another one shines in the view, but gets no numbers.
- Infill, layer lines, lenses and reflectors are not in it. In the dark, the view gets used to the lamps: it does not show if one is bright enough to read by.
- Brands differ. Before you choose, print a sample of yours: a small box, open below, with sides of 0.8, 1.2, 1.8, 2.4 and 3 mm, to put over the flashlight of a phone.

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

`tryIt` puts the object **where it is used**, directs **Try it**, and gives the design tests, as code has. An agent writes it along with the object, without being asked: one likely place, and two or three things that really happen there. [`docs/places.md`](docs/places.md) says how. `Run checks` runs every scenario in Box3D and in the beam model, and answers `PASS` or `FAIL at t = 0.65 s: maxTiltDeg 31.4° > 12°`.

```json
"tryIt": {
  "environment": {
    "name": "On a desk", "why": "Assumed: a pen cup at the back of a desk, next to a book.",
    "daylight": 0.8,
    "room": { "sizeM": [3, 2.4, 2.4], "walls": { "back": "#DDE5E2", "left": "#E9EEEC" }, "floor": "#A58B6F" },
    "items": [
      { "id": "desk", "name": "Desk", "body": "fixed", "atM": [0, 0, -0.8], "shapes": [{ "box": [1.4, 0.03, 0.7], "atM": [0, 0.725, 0], "color": "#C99A68" }] },
      { "id": "book", "name": "Book", "body": "free", "massKg": 0.4, "atM": [0.16, 0.74, -0.9], "shapes": [{ "box": [0.03, 0.21, 0.15], "atM": [0, 0.105, 0], "color": "#7C3F3A" }] }
    ],
    "object": { "on": "desk", "atM": [0, 0.74, -0.9] }
  },
  "scenarios": [
    { "id": "rest", "name": "Left alone", "description": "Nobody touches it.", "actions": [],
      "assertions": [{ "metric": "maxTiltDeg", "op": "<=", "value": 1, "label": "Tilt at rest" }] },
    { "id": "hand", "name": "A hand knocks it", "description": "Somebody pushes it aside to make room.",
      "hand": { "acts": [
        { "atS": 0.3, "grip": "flat-palm@1", "atM": [-0.04, 0.07, 0], "approach": [1, 0, 0], "thumb": [0, 1, 0] },
        { "atS": 1.8, "moveM": [0.04, 0, 0], "mostN": 3 },
        { "atS": 3, "release": true }] },
      "actions": [],
      "assertions": [{ "metric": "remainsStanding", "op": "==", "value": true, "label": "Stands after the knock" }] },
    { "id": "book", "name": "The book falls on it", "description": "The book next to it tips over, towards it.", "actions": [], "assertions": [],
      "events": [{ "atS": 0.5, "push": "book", "impulseNs": [-0.2, 0, 0], "atM": [0, 0.2, 0] }],
      "expect": [{ "item": "object", "check": "stays-on", "on": "desk" }] }
  ]
}
```

- `workshop_publish` refuses a model without a described place. Only when no place would change how it is judged, `tryIt.neutral` says why, in one sentence that is shown on screen.
- `hand`: a hand that really touches. Its fingers stop on what they meet, and it pushes, holds and turns with a limited force. [`docs/hands.md`](docs/hands.md) has an example of each grip: `flat-palm@1` to push, `cup-handle@1` to hold a cup, `lever-handle@1` with `follow` to turn the handle of a door. Under them, an agent may move the palm, close a finger, or bend each joint. A check fails when the hand goes more than 1 mm into a part, or holds nothing.
- Actors: `workshop-dummy` (1.75 m: `Idle`, `Sit`, `Reach`, `Push`) and `workshop-hand` (0.185 m: `Open`, `Grasp`, `Pinch`, `SidePinch`, `Push`). Use `scale` for another size, and `followJointId` to go along with a drawer. They are scenery: only the actions move the piece. For something that is done by hand, use `hand`.
- Actions: `open-joint` (a hinge may stop at `toDeg`), `close-joint`, `set-load`, `push`, `actor-clip`, `set-wall`. Metrics: `maxTiltDeg`, `remainsStanding`, `safetyFactor`, `maxDeflectionMm`, `wallAnchorSafety`. An assertion with a `wall` is only measured on that one.
- `kit/manifest.json` may list GLB files for the actors and the tools (`kit/actors/`, `kit/tools/`). Without them, Workshop draws its own.

### Checking a model in CI

```sh
pnpm check:model path/to/assembly.json
```

It reads the manifest and its meshes, lays out the plates of a 3D print, names a lamp whose light does not get out, runs every scenario in Box3D, prints what was measured, and exits with `1` when a scenario fails, when a part fits on no plate, or when the model cannot be read.

### Joinery tiers

**Build it** offers four ways to hold the panels of a woodwork model together: `01 Easy` (screws and brackets), `02 Flat-pack` (Minifix cams, half a turn), `03 Joiner` (dowels and glue) and `04 Japanese` (oak tenons, wedge keys and pegs). Workshop finds the joints from the dowels and the screws in `hardware`, and gives each tier its own hardware, holes, tools, steps and bill of materials. The boards and the physics stay the same. A door keeps its steel hinges in every tier.

### In your room (AR)

`View in room (AR)` makes a USDZ of the model at full size, with its drawers and doors as they stand. An iPhone opens it in AR Quick Look; any other device downloads it.

### For agents: preview server and MCP

```sh
pnpm build && pnpm workshop:serve   # http://127.0.0.1:9099, this machine only
pnpm workshop:mcp                   # MCP server on stdin / stdout
```

`EADDRINUSE 127.0.0.1:9099` means that a preview server already runs there. To have your own next to it, choose another port from 1024 to 65535 and another folder, the same ones for both, so that the addresses are right:

```sh
export WORKSHOP_PORT=9198 WORKSHOP_BUILDS_DIR=/path/to/my/builds
pnpm build && pnpm workshop:serve   # http://127.0.0.1:9198
pnpm workshop:mcp                   # in another terminal, with the same two variables
```

- `workshop_publish` `{ sourceDir, slug }` checks a model that has [its place](docs/places.md), copies it to `WORKSHOP_BUILDS_DIR/<slug>` (default: `builds/`) and gives its address, `http://127.0.0.1:9099/?build=<slug>`.
- `workshop_check` `{ manifestPath }` runs the scenarios in Box3D, says how deep a `hand` is in what it touches, and names the printed parts that fit on no plate and the lamps whose light does not get out.
- `workshop_light` `{ manifestPath, wallsMm? }` compares filaments and walls for a model with `lights`: the light that comes out, how evenly, and the source of each number.
- `workshop_printability` `{ path, printer?, filament?, layerMm?, supports?, measured?, testPiece?, coupon?, outDir? }` says [what may go wrong with a print](docs/print-checks.md), of an `assembly.json` or of an `.stl` as it lies on the plate, and whether its parts go together. It writes a test piece or the coupon to `outDir`, as STL files.
- `workshop_place` `{ slug, environment, scenario?, scenarios?, sourceDir? }` puts a published model in [another place](docs/places.md) for **Try it**, and gives what its scenarios say there.
- `workshop_scene` `{ sourceDir, slug? }` checks and plays a [free scene](docs/scenes.md), gives its measures, and publishes it when it has a `slug`. `workshop_library` `{ query? }` finds things to use again, and `workshop_keep` `{ element, sourceDir, newVersion?, retire? }` adds one to `WORKSHOP_LIBRARY_DIR` (default: `library/`).
- `workshop_list` lists the builds.
- Nothing outside of the folder of the model is read, also through a link.

## License

MIT — © 2026 Adam Naili
