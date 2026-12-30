# A hand that touches

A scenario of `tryIt` may have a `hand`. Its fingers stop on what they touch, it pushes and holds with a limited force, and the model moves only because it is pushed. Use it for anything that somebody does with the model: an `actor` and its clips are only drawn.

You give **targets**, never positions: what the hand meets decides how far it gets. All points and directions are in the assembled model, in meters, wherever the model stands.

## 1. A grip of the library, and one act after it

`workshop_library` `{ "query": "grip" }` lists them. A grip needs four values: which one, the point to hold (`atM`), the way the hand goes to get there (`approach`), and the side its thumb is on (`thumb`, across `approach`).

**Push with the flat hand**: it comes, touches, pushes once, and goes back.

```json
{ "hand": { "acts": [
  { "atS": 0.3, "grip": "flat-palm@1", "atM": [-0.04, 0.07, 0], "approach": [1, 0, 0], "thumb": [0, 1, 0] },
  { "atS": 1.8, "moveM": [0.04, 0, 0], "mostN": 3 },
  { "atS": 3, "release": true }
] } }
```

**Push the top of a thing whose foot sticks out**, as the shade of a lamp on its base: a hand sent straight at it, fingers up or down, leans on the foot with its wrist and never gets to the top. Keep the fingers level (`thumb` up), and let the palm look down into the face, along its normal. `atM` is on the face. For a ball of radius `R` whose middle is `C` high, at the height `y`: `up = (y - C) / R`, `flat = sqrt(1 - up²)`, then

```json
{ "hand": { "scale": 0.65, "acts": [
  { "atS": 0.3, "grip": "flat-palm@1", "atM": [0, 0.102, -0.0419], "approach": [0, -0.659, 0.752], "thumb": [0, 0.752, 0.659], "mostN": 1 },
  { "atS": 1.8, "moveM": [0, 0, 0.05], "forS": 0.8, "mostN": 2.5 },
  { "atS": 2.9, "release": true }
] } }
```

is `atM: [0, y, -R * flat]`, `approach: [0, -up, flat]`, `thumb: [0, flat, up]`, with `R` 0.0557, `C` 0.0653 and `y` 0.102. The push that follows is still level. Then read in the result what the hand touched first, and how high.

**Hold a cup by its handle**: the index goes through it, the thumb closes on it. `atM` is the middle of the hole.

```json
{ "hand": { "scale": 0.65, "acts": [
  { "atS": 0.3, "grip": "cup-handle@1", "atM": [0.066, 0.025, 0], "approach": [-0.57, -0.82, 0], "thumb": [-0.82, 0.57, 0] },
  { "atS": 3, "moveM": [0.03, 0.02, 0], "mostN": 6 }
] } }
```

**Turn the handle of a door**: `follow` goes along with a joint, `toDeg` for one that turns and `toM` for one that slides. `springBackNm` on that joint brings the handle back.

```json
{ "hand": { "acts": [
  { "atS": 0.3, "grip": "lever-handle@1", "atM": [0.085, 0.45, 0.08], "approach": [0, -1, 0], "thumb": [-1, 0, 0] },
  { "atS": 2.6, "follow": "lever", "toDeg": 35 },
  { "atS": 4, "follow": "lever", "toDeg": 2 },
  { "atS": 5.2, "release": true }
] } }
```

## 2. The palm and the fingers

| Act | What it does |
|---|---|
| `"palm": { "atM", "faces", "thumb" }` | The middle of the palm goes there, looking that way. |
| `"moveM": [x, y, z]` | The palm goes on by this much, as it is. |
| `"turnDeg": 30, "axis": [0, 0, 1]` | The wrist turns about the middle of the palm, or about a point given in `aboutM`. |
| `"curl": { "index": 0.8 }` | Closes some fingers: 0 is straight, 1 a fist. |
| `"follow": "lever", "toDeg": 35` | Goes along with what a joint moves. |
| `"release": true` | Opens, and goes back the way it came. |

## 3. Each joint

`"bones": { "index": [10, 95, 60], "thumb": [70, 20, 30, 40] }`: degrees from the palm to the tip, 0 is straight. The first one of the thumb swings it in front of the palm.

## For all of them

- `atS` is when it starts, in order; `forS` how long it takes; `mostN` the most force, in newtons: of the arm for an act that moves it, of each finger for one that closes them. 2 N is a light touch, 10 N a firm push.
- `side`: `"left"` or `"right"`. `scale`: 1 is 185 mm, an adult; 0.65 is a small child.
- The first act is a `grip` or a `palm`: it says where the hand comes from. Leave room there: the arm is not in the physics.
- The hand may close a drawer or a door that `open-joint` has opened. An open lid stays up by itself.
- One arm does one thing at a time: a `grip`, `palm`, `moveM`, `turnDeg`, `follow` or `release` starts when the one before it is over (`atS` + `forS`), or the model is refused. `curl` and `bones` may go along with them. After a `release`, the next act is a `grip` or a `palm`.
- A grip is over once its fingers have closed and it is known whether they hold something: about 1 s after the hand is there. What comes next waits for that, whatever its `atS`, and a `NOTE` says until when.
- What falls on the hand, or is carried to it, is stopped by it too.
- `set-load` and `set-wall` start the physics again: they are refused next to a hand. Make two scenarios of it.
- On a device that asks for less movement, the page shows how it ends.

## What the check says

`workshop_check` measures all of the skin that is seen against the real meshes, at every step: it does not say less than what is there, and up to 0.3 mm more. More than 1 mm fails, with the finger, the part, the moment and the depth. So does a hand that is stopped on its way, fingers that close on nothing, and a joint that did not follow. A push that is too weak is a `NOTE`.

It also says which part of the model the hand touched first, how high and when. When the palm was sent to one point and leans on something else, a `NOTE` says on what, how high, and how far from that point: such a push says nothing of the point you had in mind.

Change the point or the way of the hand, and never the model, to make it pass.

Not real: the arm, the softness of the skin, and the exact weight of the fingers, which are heavier than ours so that they hold.
