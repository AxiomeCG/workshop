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
| `asked` | given with the request to the agent tool, in place of what the file says |

| How serious | |
| --- | --- |
| `error` | Fix it first: it is likely to fail, or the parts do not go together. |
| `warn` | It may go wrong. |
| `note` | Good to know. |
| `unchecked` | Not checked, and why. It never counts as good. |

## One part

The part is read as it lies on the plate, the side Workshop or `print.down` chose. All the limits are `default`.

The first four of these say that nobody knows what is inside of the mesh. Nothing else of that part is then checked, its fits are `unchecked`, and no test piece is cut out of it.

| Code | What is read | Limit |
| --- | --- | --- |
| `double-faces` | Faces that are there again, with the same corners, or a body that is there twice, however its skin is split into triangles. Each edge of a body has exactly two faces. Two bodies may share an edge, as boxes that stand on each other do. | `error` for one face: what is between may be solid to one slicer, and empty to another. |
| `open-mesh` | Edges without a face on each side, looking the same way. Points less than 0.001 mm apart are one. | `error` for one edge: a mesh that is open has no inside. |
| `inside-out` | The volume, with the sign its faces give it. And whether there is something solid behind its faces: where a body goes across itself, a piece of it may be inside out. | `error` under 0, and from 4 mm² of such faces on. |
| `no-volume` | The volume. | `error` under 1 mm³. |
| `loose-piece` | A body of the mesh that does not stand on the plate (0.2 mm) and is over 0.05 mm away from any other. | `error`; `warn` for a crumb, under 1 mm³. |
| `too-large` | The box of the part, and the plate and the height of the printer. | `error` over the exact size. |
| `small-base` | What touches the plate: the section 0.1 mm up, in the middle of the first layer. | `error` under 5 mm². Under 100 mm², `warn` when the part is taller than its base is wide, `note` when it is not. |
| `tall` | The height, and the narrowest width of the base. | `warn` over 4 times. |
| `off-balance` | The middle of the weight, as if it were solid, over the outline of the base. | `warn` outside. |
| `overhang` | Faces that look down by more than 45° from the vertical, over the first millimeter: how far each patch goes out from what carries it. | See below. |
| `thin-wall` | How thick the part is, straight through, where its two sides are parallel within 30°. At least 4 mm² of it. What lies flat is counted in layers, however high they are. | `error` under one width of the nozzle (0.4 mm), `warn` under two. Lying flat: the same with layers. |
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

The answer is `overlap`, `too-tight`, `good`, `too-loose`, `out-of-reach` or `unchecked`.

**`good` has to be earned.** It means all three of these, and whenever one is missing the answer is `unchecked`, with the reason:

1. No material is in both parts. Workshop looks behind their faces too, as two solids in the same place have all of their faces against each other. Up to 0.05 mm deep is left alone: that is how far one would have to go to be out of the other there.
2. All that stops one part against the other, every way around, was judged by what that way needs.
3. Nothing kept it from being measured: both meshes have an inside, and where it matters their shapes say which of the two goes around the other.

**Two steps say it, and the second one does not trust the first.** Points on both meshes look for the place where a part has the most room, and for what stops it there. Then every pair of triangles that is near enough to matter is measured in that place, by formula: from corner to face and from edge to edge. Parts that are pressed are in each other a little: there, it also measures what is all inside of the other part and goes through none of its faces. This step knows nothing of the points. What is nearer than it may be was missed: it is added, and the place is looked for again. `good` is only said once nothing is. When that has no end, or when it goes by a place where no plane fits between the two to say which way they stop each other, the answer is `unchecked`.

What that proves is about the two meshes, in the place where they are judged, and nothing more: see [what it does not see](#what-it-does-not-see).

It does not hang on which part is named first, on how the model is turned or where it stands, nor on how a shape is split into triangles. Only the gap may change with that, by a few thousandths of a millimeter: one that is right at a limit may fall on either side of it. Where two ways leave as little once the errors of your printer are off, the answer may name the one or the other, each with its own gap.

**How the gap is read**

- As the model is assembled, and up to 3 mm from one part to the other. Two places only stop each other where a plane fits between them, with all that is around each of them on its own side. Where one part is held between sides of the other, the gap is what is left on each side once it is in the middle, so it does not matter on which side it rests.
- A point in a pit has no face straight in front of it: its gap is the one straight out of the sides of the pit, and as much less than nothing when it is too long.
- Each way is judged by itself, with what was measured on the printer for that way, and the one with the least left counts. The answer names it. A gap along the height of the print comes out in steps of one layer, and the coupon says nothing of it: this is said also when the answer is `good`.
- What goes in has the error of an outside, and what is around it the error of a hole. Which is which is read on the shapes: what is around has two sides that look at each other, with the other part between them. Where each is around the other, as with two pins in two holes, or where nothing looks back, the one that has the other on more of its sides goes in: of 16 ways around the middle of each, by 4 at least, or by 1 when it has the other all around. Where nothing looks back, it must also have it on more than half of them. These margins are rules of thumb. When the shapes do not say, and the answer would not be the same, it is `unchecked`. This only happens with a part that is bought, or with two parts that are not printed the same way up.
- Between sides that lean, as in a funnel, a part is free to go one way. Across it, the gap is measured from the middle all the same, and along it where the part is drawn. What it only lies on does not count. From 30° on, a side that leans is no side any more.
- Without sides to hold it, as with two faces, the gap is the nearest one, as it is drawn.
- The answer says so in both cases, and a `press` or a `snug` fit is then `unchecked`: nothing keeps it there. Sides that lean by less than 6° do.
- `overlap` and `out-of-reach` are an `error` on any printer. Parts that are to go into each other, with nothing of one within 3 mm of the other, are `out-of-reach` too. `too-tight` and `too-loose` are a `warn`: they depend on the gaps above, which are `default`.
- `atM` is for two parts that meet in several places: only what is within 10 mm of it counts for the answer, and both ends of a gap have to be there. A lever that misses its stop by 0.6 mm is `out-of-reach`, also when it touches something 10.05 mm away. A face that goes across that limit counts up to it, but for the last hundredth of a millimeter. That they are in each other somewhere else is still told, and so is that they may come out as one.
- `"printedInPlace": true` is for parts that leave the plate already assembled: under 0.35 mm anywhere, they may come out as one (`may-fuse`, `warn`), also when they touch or are in each other by no more than what is left alone. So may two bodies of one mesh that are 0.05 to 0.35 mm apart.

**Without a fit**

- Parts that overlap are named all the same: `error` for two printed ones, `warn` for a printed one and a bought one, as a screw may cut its own thread. Those that are less than 1 mm apart are `unchecked`.
- When one of two parts has no inside, and the two are not clearly apart, that is `unchecked` too, with the reason: nobody can say whether they are in each other. This counts for bought parts as well. Two bought parts are not looked at.

**Room**

- `space` is the room the object has to go in. It may be turned by a quarter. The report says how much is left the tightest way. `no-room`: `error` when it does not fit, `warn` with less than 1 mm left.

## Your printer

The gaps above are for a 0.4 mm nozzle and PLA, and for a printer on which an outside comes out as drawn and a hole 0.20 mm smaller. That is what [one study](https://doi.org/10.3390/pr11102810) found on one printer. Yours is another one.

`Download coupon` gives a small plate, 20.00 mm wide, with a hole of 10.00 mm. Print it, measure both, and type them in. Every gap follows: with an outside 0.09 mm too wide, a slide fit needs 0.045 mm more on each side. It counts for a way as far as that way goes across the plate: all of it for an upright wall, 0.7 of it at 45°, and nothing of it along the height. What you typed stays in this browser, for that printer and that plastic. An agent gives it with `measured`.

What is bought, in the group `hardware`, has the size of its mesh: no correction there.

## A test piece

Print the clip before the whole box. `Test piece` cuts a cube out of a part, around the place you touch, or out of both parts of a fit. It is one closed body, the one you touched: what else the cube cuts off is left out, and Workshop says so. It lies on the plate the way the whole part does, so that its layers run the same way, and it says about how much it weighs. Each edge of it has exactly two faces. When it is not closed like that, when two bodies are in the same place in it or go through each other, or when it would stand on less than 5 mm², there is no file, and Workshop says why. What two bodies share would be in the file twice, and Workshop does not join them: do that in your CAD. Bodies that only touch each other stay together, and a hollow stays a hollow. Each part has a file name of its own, also when two ids only differ by a capital.

## What it does not see

- Another place with more room, when there is no more of it on the way there. The gap is then said to be smaller than it could be, and never larger.
- With `atM`, a spot that is too narrow right before the 10 mm end, where what stops the part is past them. A bar with 0.16 mm under it and over it, and a ramp of 10° that comes down on it from 9.55 mm on, has 0.08 mm left where the 10 mm end: for `slide`, which takes 0.15, it is `good` at 0.16. Without `atM`, it is `too-tight`. So leave `atM` out once as well, where a shape goes on past that limit. Right there, an answer may also be `unchecked` once the two parts are named the other way around.
- How well this does on threads that go into each other, and on surfaces that are curved two ways against each other, as a ball in its cup: they are measured like all the rest, but the checks were hardly tried on them. Print a test piece of these first.
- The shape that a mesh stands for: a round part is measured by its flats, and a coarse mesh has other gaps than the part that was drawn.
- How strong a part is, and how well its layers hold together.
- What your slicer does: walls, infill, speed, heat, supports and the marks they leave.
- The first layer that spreads, a part that shrinks or bends as it cools, a wet filament.
- Parts that move: fits are read as the model is assembled, and never with a joint open.
- How a part gets to its place: an opening that is narrower than what has to go through it is not seen once the part is behind it.
- Gaps along the height of the print: they come out in steps of one layer, and your two measures say nothing of them. Workshop tells when a gap is one of these.
- What turns or bends to go in: a part is only moved, and never turned, to find the gap around it.
- The scale of your file: a part drawn too large is a good part to it.
