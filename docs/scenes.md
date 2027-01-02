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

Whole ones: `examples/night-light-and-cat` (copy a lamp next to it first), `examples/big-cat-side-table`, and three mechanisms: `examples/star-machine` draws with three cams, `examples/bee-toy` flaps its wings, `examples/two-gears` gets stuck.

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
| `joints[]` | What turns or slides on what, and what follows what: see below. |
| `traces[]` | The lines that things leave: see below. |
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

### Joints

A joint lets an item turn about an axis, or slide along it, and nothing else. All of them are at 0 where the file puts the items. In `joints[]`, each has an `id` and:

| Field | |
| --- | --- |
| `pivot` or `slide` | The item that turns, or the one that slides. It is `free`. |
| `on` | What holds it: another item. Without it, the room, which never moves. |
| `axis` | Which way is positive, from the item and turned with it: along it for a slide, as a right hand closes around it for a pivot. `atM`, for a pivot: a point of the axis, from the origin of the item. |
| `limitsDeg` or `limitsM` | Its stops, `[-30, 90]`: from 0 or less to 0 or more. |
| `frictionNm` or `frictionN` | What it takes to make it move. |
| `spring` | `nmPerDeg`, `restDeg`, or `nPerM`, `restM`; and `damping` (0.1): 0 swings for ever, 1 does not swing. |
| `motor` | `mostNm`, `speedDegS`, or `mostN`, `speedMS`. It gives what it takes to keep its speed, and no more than its most. Without a speed it holds still, until a `drive`. |
| `byHand` | `true`: one may turn or push it with a finger or the mouse, also through what hangs on it. A hand gives 20 N at most, and goes no faster than 4 turns or 1 m a second. |
| `follows` | Another joint leads it: see the next part. |

An item hangs on its first joint. Another joint of the same item closes a loop, as the wrist of a piston on its rod. What a joint holds does not touch what holds it.

### Links

`"follows"` names the `joint` that leads, and one way to follow it:

| | |
| --- | --- |
| `"ratio": -0.5` | Gears and belts: half as far, the other way. For two joints of the same kind. |
| `"perTurnM": 0.02` | A rack or a screw: a slide that goes 2 cm for a turn of the pivot that it follows. |
| `"cam": [[0, 0], [90, 0.01], [180, 0.02]]` | A cam: at how many degrees of the pivot that it follows, and where it is then, in meters, or in degrees for a pivot. It starts with `[0, 0]` and is back there after a turn. The curve goes through the points, and not over them. |

A link is **imposed**: no teeth and no cams touch. So nothing slips, jumps or wears, and what is linked passes through each other; draw the teeth and the cams with `"only": "seen"`. But its force is worked out, both ways: a follower that is stuck stops the crank, and a motor that is too weak stalls.

### Events

Each has `atS`, and one thing to do. At the same second, a `drop` comes first, then a `launch`, then a `push`:

| | |
| --- | --- |
| `"move": "cup", "toM", "turnDeg", "forS"` | Carries what is `held`, or a `ghost`. |
| `"drop": "cup"` | Lets go of it. |
| `"push": "cup", "impulseNs": [x, y, z], "atM"` | A knock, in newton seconds: 1 N·s gives 1 kg a speed of 1 m/s. `atM` is where, from its origin; without it, in its middle. |
| `"launch": "cat", "toM", "overM"` | A jump or a throw: the speed is worked out to bring its origin down at `toM`, passing `overM` above the higher of both ends. |
| `"drive": "turn", "speedDegS"` or `"speedMS", "forS"` | Gives the motor of a joint another speed. After `forS` it stops, and holds. |
| `"camera": { "fromM", "lookAtM" }, "forS"` | Another view. |

### Traces

`{ "id": "drawing", "by": "pen", "atM": [0, -0.02, 0], "on": "paper", "color": "#27406B", "widthM": 0.002 }`: where the point `atM` of `by` is within half a millimeter of `on`, an item or the `floor`, it leaves a line there, which goes along with it. The line is drawn, and holds nothing back. It stays until the play starts again, and ends right at `mostM` (10 m; 50 at most), or after 6,000 points, which is some 25 s of curves. `wanted` has the lines that it should be, each as points from the origin of `on`, or from the middle of the floor: with it, `offM` says how far off it is.

### Expect

- `{ "item": "lamp", "check": "stays-upright" }`, or `"tips-over"`: 45° is the limit. (`remainsStanding` of a model, and the crowd test, call it fallen from 30° on: past that, a piece of furniture does not come back.)
- `{ "item": "lamp", "check": "stays-on", "on": "table" }`, or `"ends-on"`: what is right under its middle, 3 cm away at most. `"on": "floor"` works too. When there is only a hole or a hollow of a mesh between the two, the result is `UNSURE` and not `PASS`. `stays-on` counts from 0.5 s on and lets it hop for 0.25 s: the result says how long and how high it did, and the limit.
- `{ "item": "table", "measure": "tiltDeg", "most": 5 }`, with `most` or `least`; `movedM` is how far it went from its place. Both are the most during the play.

- `{ "joint": "turn", "measure": "endDeg", "least": 359, "most": 361 }`: where a pivot is at the end, from its start; `travelDeg`: how far apart the two ends of its way were. `endM` and `travelM` for a slide.
- `{ "joint": "turn", "check": "stalls" }`: for the last half second, its motor gives all it has, and does not move it. What goes back and forth moves.
- `{ "trace": "drawing", "measure": "offM", "most": 0.0005 }`: how far the line is from the wanted ones, or they from it, at the worst place; `lengthM`: how long it is.

Expect a failure when that is the point: a table that `tips-over`. A result near a limit may turn with one centimeter: try some places before you conclude.

### Not sure

`ok` is true when all that is expected came true, with the values of the file. What could not be worked out as it was asked for is `UNSURE` and not `PASS`, and `warnings` says why in sentences: pass them on. So it is when

- something goes too fast to be followed: a spring that swings more than 20 times a second with a `damping` under 1, a cam that lifts in less than 0.05 s, what turns 30 times a second next to something, what hangs on something that is carried round more than 7 times a second, two things that fly by each other;
- something on a joint was pushed more than 2 mm out of its place: what pushed it may have gone into it, or through it;
- something on a joint is so light for what it bears that this is more than 2 mm in it. A ram of 10 g that presses on a crate with 100 N ends 4.4 mm in it, a quarter of that in what never moves, and half of it at twice the weight;
- something with a `bounce` came back from a part that gives way on its joint: there, it comes back slower than it should. A part at its stop is as solid as the stop;
- two parts that are linked hit loose things at the same moment, faster than 0.1 m/s: how fast each of these goes on from there may be far off;
- something stood on a part that turns for so long that it crept more than 2 mm away from the axis;
- a loop came more than 2 mm apart, or got stuck while it was going;
- the play ends before the last event;
- a line had its 10 m, and the file does not say `mostM`, or it had its 6,000 points.

`warnings` also says when something ten times as heavy pushed a part aside by half a millimeter or more, and when what a part bears is that far in it. That result holds, and a heavier part holds better.

## A crank that lifts

```json
{
  "schemaVersion": "1.0", "id": "lifter", "name": "A crank that lifts a ball",
  "items": [
    { "id": "stand", "body": "fixed", "shapes": [{ "box": [0.24, 0.01, 0.16], "atM": [0, 0.005, 0], "color": "#8A6246" }, { "cylinder": [0.006, 0.05], "atM": [-0.04, 0.035, 0], "color": "#8A6246" }] },
    { "id": "crank", "use": "crank@1", "atM": [-0.04, 0.061, 0] },
    { "id": "ball", "body": "free", "massKg": 0.05, "atM": [0.08, 0.03, 0], "shapes": [{ "ball": 0.015, "color": "#EDB445" }] }
  ],
  "joints": [
    { "id": "turn", "pivot": "crank", "on": "stand", "axis": [0, -1, 0], "motor": { "mostNm": 0.1 }, "byHand": true },
    { "id": "lift", "slide": "ball", "on": "stand", "axis": [0, 1, 0], "follows": { "joint": "turn", "cam": [[0, 0], [90, 0.01], [180, 0.02], [270, 0.01]] } }
  ],
  "events": [{ "atS": 0.5, "drive": "turn", "speedDegS": 180, "forS": 4 }],
  "expect": [{ "joint": "turn", "measure": "endDeg", "least": 719, "most": 721 }, { "joint": "lift", "measure": "travelM", "least": 0.019 }]
}
```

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

256 KiB for the file, 150 items, 64 shapes in one and 600 together, each part of a model counting for one, 24 joints, 360 points in a cam, 4 traces, 60 events within 60 s, 20 m from the middle, 2000 kg for a thing, also for a model with all its parts, 25 MiB for a mesh and 100 MiB for all the files. All files are in the folder of the scene, and not under `library`, which is for what is named with its version: no address, no `..`, no link that leads out.

Things are rigid: nothing bends or breaks. There are no hands, no ropes, no cloth, no water and no code of your own yet. At a hit, things go into each other for a moment, by up to 6 mm in the cases tried.

A `cylinder` and a `cone` meet other things with 16 flat sides, and the results do not say so: one that lies on a slope of less than 11° does not roll, and as a wheel it takes 2.5 % less to turn than a round one. A `ball` and a `capsule` are round.

Give parts and motors the weights and the efforts of real ones. What is ten times as heavy as a part on a joint, or more, pushes it aside at a hard hit, and goes into it for a moment: by up to 10 mm for a ball of 5 kg that fell by half a meter on an arm of 50 g, where the results are `UNSURE`. A pen that pushes a crate of 1 kg swings in and out of it by some 3 mm when it weighs 20 g and its carriage too, and stays within 0.1 mm of it at 50 g on a carriage of 100 g. Once a part was pushed aside by more than 2 mm, the result is `UNSURE`. A pen that its carriage presses against what never moves stops within 0.3 mm of it, and within 0.8 mm when it weighs ten times as much as the carriage. Two linked jaws that close on a loose crate push it aside for a moment: by less than 1 mm in nine grips out of ten. The lighter they are for their motor, the farther.

What falls or slides freely is some 2 ms ahead of the formula: by 6 mm after half a second down a slope of 37°. A spring that swings up to 20 times a second goes as far as it should to 4 %. What goes along a joint while its base is carried, turned or let go of is right to what it goes in 1/120 s and to 1 % of its way, in 95 mechanisms out of 100. Nothing turns more than 30 times a second next to a mechanism, or 7.5 times in a scene without joints, where the results do not say so: there, a ball with a radius of 3 cm never rolls faster than 1.4 m/s.

How fast a thing goes on after a hit is right to 15 %, and now and then to 25 %. How far something that falls pushes a part down that a motor or a spring holds is right to what it goes in 1/240 s, 10 mm at 2.4 m/s, as long as that motor can hold what weighs there. In a scene without joints, a hit is right to 30 %, something light and slow may lose half of its speed, and the results do not say so.

What comes slower than 1 m/s does not bounce: after a fall of less than 10 cm, a thing may stay where it lands, whatever its `bounce`. What stands on something that turns creeps away from the axis: 10 cm from it, by 5 mm over half a turn in a second. In a scene without joints that is 5 cm, and the results do not say so.

### Wrong, and the results do not say so

Each of these was played, `ok` was true for an expectation between the two numbers, and there were no `warnings`. Leave more room than that around a limit.

| What | Workshop says | Right is |
| --- | --- | --- |
| On ice, 2.49 kg on a slide hits 58 g at 0.54 m/s. How fast that goes on | 0.66 m/s | 0.53 m/s |
| In a scene without joints, 69 g hit 0.94 kg at 0.15 m/s. How fast that goes on | 5 mm/s | 10 mm/s |
| Two linked rams of 90 g go at 0.18 m/s. One hits 1.62 kg, and right after that, slower than 0.1 m/s by now, the other one hits 0.98 kg. How fast this goes on | 8 mm/s | 3 mm/s |
| 1.71 kg fall by 204 mm on a plate of 30 g that a motor holds with 776 N. How far down the plate goes | 0.4 mm | 4.4 mm |
| Two linked jaws of 20 g close with 5 N on a loose crate of 0.2 kg. How far aside it goes | 1.6 mm | 0 |
| A ram at 0.3 m/s lifts a plate of 20 g with 1 kg on it off its stop. How high it is after half a second | 147 mm | 149 mm |
| A base is carried by 1.3 m in 0.37 s. The crank on it has 0.118 N·m, too little to hold on the way, and a cam lifts its follower by 31 mm. Where the follower is 0.3 s later | 21 mm | 5 mm |
| A base is turned in 0.32 s and then let go of. A part on it slides from one stop to the other, 218 mm apart. How far from its start it is 0.4 s later | 146 mm | 176 mm |

The last two are right as steps that are 8 times as short give them, and the others by hand. Of 449 random mechanisms that touch nothing, 41 were off by more than 1/240 s, 0.2 mm or 0.2° and 0.5 % of their way, and 39 of these without a word: 38 of the 41 had a base that is carried, turned or let go of.
