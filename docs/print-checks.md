# Before you print

Workshop reads the meshes of a printed model before a slicer does, and says what may go wrong: a mesh with a hole, a shelf with nothing under it, a base that is too small, and above all parts that do not go together. It is a check of the shape. It never says that a part will come out well.

- **In the page**: `Before you print`, next to the plate. A touch on a notice shows its place on the part, what to do, and the numbers. `Copy this request` has all of it in words, for whoever draws the part.
- **For an agent**: `workshop_printability`, the same report as JSON, for an `assembly.json` or for an STL as it lies on the plate.

![A latch with a shelf that goes out at 70°: the notice, and the face in red on the part](print-checks-preview.jpg)

![On a phone: a notice, the fits, a test piece, and the printer](print-checks-phone.jpg)

## What a notice has

A code, how serious it is, the parts, the place in the assembled model, what is wrong, what to do, and the numbers behind it. Each number says where it comes from:

| From | |
| --- | --- |
| `mesh` | worked out from the meshes |
| `measured` | read on your caliper, and typed in |
| `default` | a usual value. Nobody measured it on your printer |
| `written` | in the file of the model |

| How serious | |
| --- | --- |
| `error` | Fix it first: it is likely to fail, or the parts do not go together. |
| `warn` | It may go wrong. |
| `note` | Good to know. |
| `unchecked` | Not checked, and why. It never counts as good. |

## One part

The part is read as it lies on the plate, the side Workshop or `print.down` chose. All the limits are `default`.

| Code | What is read | Limit |
| --- | --- | --- |
| `open-mesh` | Edges without a face on each side, looking the same way. Points less than 0.001 mm apart are one. | `error` for one edge. Nothing else of that part is then checked: a mesh that is open has no inside. |
| `inside-out` | The volume, with the sign its faces give it. | `error` under 0. |
| `no-volume` | The volume. | `error` under 1 mm³. |
| `loose-piece` | A body of the mesh that does not stand on the plate (0.2 mm) and is over 0.05 mm away from any other. | `error`; `warn` for a crumb, under 1 mm³. |
| `too-large` | The box of the part, and the plate and the height of the printer. | `error` over the exact size. |
| `small-base` | What touches the plate: the section 0.1 mm up, in the middle of the first layer. | `error` under 5 mm². Under 100 mm², `warn` when the part is taller than its base is wide, `note` when it is not. |
| `tall` | The height, and the narrowest width of the base. | `warn` over 4 times. |
| `off-balance` | The middle of the weight, as if it were solid, over the outline of the base. | `warn` outside. |
| `overhang` | Faces that look down by more than 45° from the vertical, over the first millimeter: how far each patch goes out from what carries it. | See below. |
| `thin-wall` | How thick the part is, straight through, where its two sides are parallel within 30°. At least 4 mm² of it. What lies flat is counted in layers. | `error` under one width of the nozzle (0.4 mm), `warn` under two. Lying flat: the same with layers. |
| `warp` | The longest way across the base. | `warn` over 150 mm in PLA or TPU, 120 mm in PETG, 80 mm in anything else. |
| `tongue` | A tongue or a pin of 3 mm at most that stands up, free at one end, over 4 times as long as it is thick, and over 5 mm. | `warn`: it bends across its layers. It says nothing of how strong it is. |
| `mass` | From a skin of 0.8 mm with 10 % of infill to one of 1.3 mm with 20 %. The page always says it. | `note` when `printSpec.grams` is not in between; `warn` when it is over that of solid plastic. |

**Overhangs.** A low point that only joins the rest of the part over 0.2 mm higher up starts in mid-air: `error`, also when it is sharp. A patch that goes out by 1 mm at most is left alone. One that is carried on two opposite sides is a bridge: nothing up to 10 mm, `warn` up to 50 mm, `error` beyond. Any other is a `warn` up to 60° and an `error` when it is flatter. A roof up to 60° is never more than a `warn`, however wide: each of its layers stands on the one below. With `"supports": true`, all of them are a `note`: the slicer holds them up.

Where these limits come from: 45 to 60° and walls of one line at least, [Prusa](https://help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135); supports from 45° on, [Bambu Lab](https://wiki.bambulab.com/en/filament-acc/filament/print-quality/overhang); large flat bases that lift, and thin walls that should not bend across the layers, [Protolabs Network](https://www.hubs.com/knowledge-base/what-is-fdm-3d-printing/), without numbers. The others are rules of thumb.

## Parts that go together

Nobody can guess what two parts are meant to do. Say it, in `assembly.json`:

```json
"fits": [
  { "id": "lever-in-bracket", "partIds": ["lever", "bracket"], "kind": "slide" },
  { "id": "lever-on-latch", "partIds": ["lever", "latch"], "kind": "touch", "atM": [0.012, 0.03, 0] }
],
"space": { "name": "Cutlery drawer", "sizeMm": { "width": 300, "depth": 450, "height": 62 } }
```

| `kind` | What you expect | Gap on each side, in the model: from, aim, to |
| --- | --- | --- |
| `press` | goes in by force and stays | −0.05 · **0.05** · 0.075 mm |
| `snug` | pushed in by hand, no play | 0.075 · **0.10** · 0.15 mm |
| `slide` | slides, without a rattle | 0.15 · **0.20** · 0.275 mm |
| `free` | moves freely | 0.275 · **0.35** · 0.50 mm |
| `touch` | the two meet | 0.05 mm apart at most |

- The gap is read where the two meshes face each other, as the model is assembled. When one part is held between two sides of the other, it is half of what it can move, so it does not matter on which side it rests. Of several such directions, the tightest one counts.
- The answer is `overlap`, `too-tight`, `good`, `too-loose` or `out-of-reach`. `overlap` (over 0.05 mm deep) and `out-of-reach` are an `error` on any printer. Parts that are to go into each other, with nothing of one in front of the other within 3 mm, are `out-of-reach` too. `too-tight` and `too-loose` are a `warn`: they depend on the gaps above, which are `default`.
- `atM` is for two parts that meet in several places: only what is within 10 mm of it counts.
- `"printedInPlace": true` is for parts that leave the plate already assembled: under 0.35 mm, they may come out as one (`may-fuse`, `warn`). So may two bodies of one mesh that are 0.05 to 0.35 mm apart.
- Parts that overlap are named also when no fit is declared: `error` for two printed ones, `warn` for a printed one and a bought one, as a screw may cut its own thread. Those that are less than 1 mm apart without one are `unchecked`.
- `space` is the room the object has to go in. It may be turned by a quarter. The report says how much is left the tightest way. `no-room`: `error` when it does not fit, `warn` with less than 1 mm left.

## Your printer

The gaps above are for a 0.4 mm nozzle and PLA, and for a printer on which an outside comes out as drawn and a hole 0.20 mm smaller. That is what [one study](https://doi.org/10.3390/pr11102810) found on one printer. Yours is another one.

`Download coupon` gives a small plate, 20.00 mm wide, with a hole of 10.00 mm. Print it, measure both, and type them in. Every gap follows: with an outside 0.09 mm too wide, a slide fit needs 0.045 mm more on each side. What you typed stays in this browser, for that printer and that plastic. An agent gives it with `measured`.

What is bought, in the group `hardware`, has the size of its mesh: no correction there.

## A test piece

Print the clip before the whole box. `Test piece` cuts a cube out of a part, around the place you touch, or out of both parts of a fit. It is one closed body, the one you touched: what else the cube cuts off is left out, and Workshop says so. It lies on the plate the way the whole part does, so that its layers run the same way, and it says about how much it weighs. When that body is not closed, or would stand on less than 5 mm², there is no file, and Workshop says why.

## What it does not see

- How strong a part is, and how well its layers hold together.
- What your slicer does: walls, infill, speed, heat, supports and the marks they leave.
- The first layer that spreads, a part that shrinks or bends as it cools, a wet filament.
- Parts that move: fits are read as the model is assembled, and never with a joint open.
- Gaps along the height of the print: they come out in steps of one layer, and your two measures say nothing of them. Workshop tells when a gap is one of these.
- The scale of your file: a part drawn too large is a good part to it.
