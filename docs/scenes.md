# Free scenes

A scene is one file, `scene.json`: a room, things, lights, what happens and what is expected. Workshop draws it and plays it in Box3D. It needs no code, and nothing to build.

## Work with it

1. `workshop_library` `{ "query": "cat" }`: look for what is there before you describe it.
2. Write `scene.json` in a folder of its own, with the meshes and models it names.
3. `workshop_scene` `{ "sourceDir": "…" }`: gives each mistake with its place, or the measures.
4. The same with a `"slug"`: publishes it and gives the address. A page that is open follows the next ones by itself.
5. `workshop_keep` `{ "element": "cat", "sourceDir": "…" }`: keeps a thing for other scenes.

To try one object where it is used, write a [place](places.md) for it instead: it keeps its own tests and its light test.

Pass on `sources` with the results: it says what is physics, what is a formula and what is only for show.

## The smallest scene

```json
{
  "schemaVersion": "1.0", "id": "mug", "name": "A mug on a shelf",
  "items": [
    { "id": "shelf", "body": "fixed", "shapes": [{ "box": [0.6, 0.02, 0.2], "atM": [0, 0.5, 0], "color": "#C99A68" }] },
    { "id": "mug", "body": "free", "massKg": 0.35, "atM": [0, 0.51, 0], "shapes": [{ "cylinder": [0.04, 0.09], "atM": [0, 0.045, 0] }] }
  ],
  "events": [{ "atS": 1, "push": "mug", "impulseNs": [0, 0, 0.7] }],
  "expect": [{ "item": "mug", "check": "ends-on", "on": "floor" }]
}
```

Two whole ones: `examples/night-light-and-cat` (copy a lamp next to it first) and `examples/big-cat-side-table`.

## Units and axes

Meters, kilograms, seconds, degrees. X goes right, Y up, Z towards the viewer. The middle of the floor is `[0, 0, 0]`. `turnDeg` turns about X, then Y, then Z. Colors are `#RRGGBB`. A field that is not known is refused.

## The file

| Field | What it is |
| --- | --- |
| `room` | `sizeM` [width, height, depth], `floor` color, `walls` { `back`, `left`, `right`, `front`: color } (leave out the one you look through), `trim` color of the skirting and the window frames, `friction` of the floor, `openings`. Without a room, there is only a floor. |
| `openings[]` | `wall`, `atM` [middle along the wall in x or z, lower edge], `sizeM` [width, height], `pane`: the color seen through its glass. Without `pane`, it is a hole. |
| `daylight` | 0 (night) to 1. |
| `camera` | `fromM`, `lookAtM`. |
| `items[]` | What stands in it: see below. |
| `lights[]` | `id`, `atM`, `kelvin`, `lumens`, and `on`: the item it goes along with (`atM` is then from its origin). At most 4. For show: use **Try it** on a model for a light that is worked out. |
| `events[]` | What happens: see below. |
| `expect[]` | Its tests: see below. |
| `durationS` | Without it, the scene ends when all is at rest, 8 s after the last event at most. |

### Items

`id`, `atM` and `turnDeg`, then one of two:

- **ready**: `"use": "cat@1"`, with `"with": { "massKg": 7.5 }` for its params;
- **described**: `body`, and `shapes` or `model`.

| `body` | |
| --- | --- |
| `free` | Falls, slides, tips and is pushed. Needs `massKg`. |
| `held` | Carried through the air by `move`, until `drop`. Needs `massKg`. |
| `fixed` | Never moves, and stops what hits it. |
| `ghost` | Seen, and touches nothing. |

A shape has one of `box` [width, height, depth], `ball` radius, `cylinder` [radius, height], `cone` [radius below, radius above, height], `capsule` [radius, whole height], `glb` "file.glb". They stand along Y, and `atM` is their middle. Then, if you like: `turnDeg`, `color`, `roughness`, `glow`, `opacity`, `roundM` for a box, and `only`: `"seen"` for a detail that nothing touches, `"touch"` for a simple form that stands in for a complicated one. A mesh has one color, and touches as its convex hull: a hole in it is filled. The physics follows the `roundM` of a box with flat cuts: what is seen is all inside of them, and they go out of it by up to 9 % of that radius along an edge and 17 % at a corner. A radius under about 0.9 mm, or 0.02 % of the longest side, is too small to cut: the edges stay square, 41 % and 73 % of it away. For a ball, use `ball`: a box that is all rounded still has flat sides, and does not roll.

`model` is an `assembly.json` next to the scene: it has the mass and the materials of its parts, and its drawers and doors stay shut.

Also: `name` on screen, `friction` (0.6), `bounce` (0 to 1), `scale`, `upright` (it cannot tip, as an animal that keeps its balance), `note`: what is guessed or only for show.

### Events

Each has `atS`, and one thing to do. At the same second, a `drop` comes first, then a `launch`, then a `push`:

| | |
| --- | --- |
| `"move": "cup", "toM", "turnDeg", "forS"` | Carries what is `held`, or a `ghost`. |
| `"drop": "cup"` | Lets go of it. |
| `"push": "cup", "impulseNs": [x, y, z], "atM"` | A knock, in newton seconds: 1 N·s gives 1 kg a speed of 1 m/s. `atM` is where, from its origin; without it, in its middle. |
| `"launch": "cat", "toM", "overM"` | A jump or a throw: the speed is worked out to bring its origin down at `toM`, passing `overM` above the higher of both ends. |
| `"camera": { "fromM", "lookAtM" }, "forS"` | Another view. |

### Expect

- `{ "item": "lamp", "check": "stays-upright" }`, or `"tips-over"`: 45° is the limit. (`remainsStanding` of a model, and the crowd test, call it fallen from 30° on: past that, a piece of furniture does not come back.)
- `{ "item": "lamp", "check": "stays-on", "on": "table" }`, or `"ends-on"`: what is right under its middle, 3 cm away at most. `"on": "floor"` works too. When there is only a hole or a hollow of a mesh between the two, the result is `UNSURE` and not `PASS`. `stays-on` counts from 0.5 s on and lets it hop for 0.25 s: the result says how long and how high it did, and the limit.
- `{ "item": "table", "measure": "tiltDeg", "most": 5 }`, with `most` or `least`; `movedM` is how far it went from its place. Both are the most during the play.

Expect a failure when that is the point: a table that `tips-over`. A result near a limit may turn with one centimeter: try some places before you conclude.

## The library

A thing that may serve again is written once in `elements`, as a draft of its scene, and used by its name:

```json
"elements": { "lantern": {
  "name": "Paper lantern", "description": "Hangs or rolls.", "rights": "Made for this scene, MIT.",
  "params": { "massKg": { "default": 0.2, "min": 0.1, "max": 1, "unit": "kg" }, "paper": { "default": "#FFEEDD" } },
  "item": { "body": "free", "massKg": "$massKg", "shapes": [{ "ball": 0.15, "atM": [0, 0.15, 0], "color": "$paper" }] },
  "example": { "items": [{ "id": "one", "use": "lantern" }], "expect": [{ "item": "one", "check": "ends-on", "on": "floor" }] }
} },
"items": [{ "id": "lantern", "use": "lantern", "with": { "massKg": 0.3 } }]
```

- **Draft**: lives in its scene. **Kept**: `workshop_keep` plays its `example`, which must pass, then writes `library/<name>/<version>/` (`element.json`, `image.png`, its meshes). **Retired**: not proposed any more, and still there for the scenes that use it.
- A version is never changed. `"newVersion": true` makes the next one, and a scene goes on with the version it names.
- A published scene carries a copy of what it uses.

## Limits

256 KiB for the file, 150 items, 64 shapes in one and 600 together, each part of a model counting for one, 60 events within 60 s, 20 m from the middle, 2000 kg for a thing, also for a model with all its parts, 25 MiB for a mesh and 100 MiB for all the files. All files are in the folder of the scene, and not under `library`, which is for what is named with its version: no address, no `..`, no link that leads out.

Things are rigid: nothing bends or breaks. There are no hands, no ropes, no water and no code of your own yet.
