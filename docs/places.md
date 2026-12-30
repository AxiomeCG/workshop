# A place for Try it

An object that is used somewhere is tried there. **Write its place at the same time as the object, without being asked**: a night light on a bedside table, a soap dish next to a basin, a phone stand on a desk. Workshop needs no code for it, and no build. `workshop_publish` refuses a model without a described place.

## Choose

1. **Is there a use?** What was said comes first (“for my daughter's room”), then what the object is for. Nearly everything has one. Only when no place would change how it is judged, as for a gear that is hidden in its machine, `"environment": "grid"` goes with `"neutral"`: your reason for this very object, in one sentence. It is shown on screen, and comes back when it is published: pass it on.
2. **Pick one place, the most likely, and say so.** Do not ask first, unless the answer would change the result (indoors or out, on a wall or on a table). Write what you assumed in `why`, one sentence that is shown on screen, and say it in your answer: it is then corrected with one word.
3. **Look before you draw**: `workshop_library` `{ "query": "bathroom" }`. A `kind` of `place` is used whole, a `thing` goes among the items.
4. **Two or three scenarios, not ten**: what really happens to it there. A child grabs it, a cat jumps next to it, a wet hand knocks it, somebody bumps the table. One quiet scenario, one likely accident, one hard one. Left alone is not enough: a note says so.
5. **Try it in use**, with what it carries or holds: empty, an object says little about how it stands on a real day.
6. **Never move things to make a test pass.** A scenario that fails is a result: show it, and say what it means for the object.

## Write

In `assembly.json`. The room, the items, the lights, the events and what is expected are those of a [scene](scenes.md), and `object` is new: where the model stands.

```json
{ "tryIt": {
  "environment": {
    "name": "Next to the basin",
    "why": "Assumed: a soap dish next to a bathroom basin, with wet hands around.",
    "daylight": 0.8,
    "room": { "sizeM": [2.2, 2.4, 1.8], "walls": { "back": "#DCE7E6", "left": "#EDF2F0" }, "floor": "#8C9A9B" },
    "items": [
      { "id": "counter", "name": "Counter", "body": "fixed", "atM": [0, 0, -0.65], "shapes": [{ "box": [1.2, 0.85, 0.5], "atM": [0, 0.425, 0], "color": "#F4F1EA" }] },
      { "id": "bottle", "name": "Shampoo", "body": "free", "massKg": 0.4, "atM": [0.3, 0.85, -0.7], "shapes": [{ "cylinder": [0.03, 0.2], "atM": [0, 0.1, 0], "color": "#5F86A3" }] }
    ],
    "camera": { "fromM": [0.6, 1.35, 0.3], "lookAtM": [0.05, 0.88, -0.6] },
    "object": { "on": "counter", "atM": [0, 0.85, -0.6], "turnDeg": [0, 15, 0] }
  },
  "scenarios": [
    { "id": "rest", "name": "Left alone", "description": "Nobody touches it.", "actions": [],
      "assertions": [{ "metric": "maxTiltDeg", "op": "<=", "value": 1, "label": "Tilt at rest" }] },
    { "id": "bottle", "name": "The bottle falls on it", "description": "An elbow knocks the shampoo over, towards it.", "actions": [], "assertions": [],
      "events": [{ "atS": 0.5, "push": "bottle", "impulseNs": [-0.25, 0, 0.05], "atM": [0, 0.18, 0] }],
      "expect": [{ "item": "object", "check": "stays-on", "on": "counter" }] }
  ]
} }
```

- `object.on` is the item it stands on, or `"floor"`; `atM` is the bottom middle of the model; `turnDeg` only turns it about Y. In `events` and `expect`, the model is the item `"object"`.
- `camera` shows the model and what is around it. Close enough to see the object: 1 to 1.5 m for what fits in a hand.
- `actions` and `assertions` still work: a `push`, a `hand` and an `actor` are from the model, wherever it stands. What somebody does to it is a [`hand`](hands.md): it really touches the model and the furniture. Feet of a person are on the floor: their `anchorM` has minus the height of the furniture.
- **Several places**: name them in `tryIt.places`, use a name as the `environment`, and give a scenario its own `"environment": "narrow-shelf"`.
- **Of the library**: `"environment": "childs-bedroom@1"`, or `{ "use": "childs-bedroom@1", "why": "…", "object": { "on": "table", "atM": [0.1, 0.5, -1.2] } }` to say it otherwise.
- `daylight`: 0 is night. In the light test of a lamp, “All else off” switches the rest of the place off.

## Check, publish, move

1. `workshop_check` `{ "manifestPath": "…/assembly.json" }`: the results, and in `notes` what is missing or only drawn. A model that cannot stand there is refused with what to change: in a wall, over nothing, too near to an edge.
2. `workshop_publish` `{ "sourceDir": "…", "slug": "soap-dish" }`: the place goes along, with its things of the library.
3. “Put it in a bathroom”: `workshop_place` `{ "slug": "soap-dish", "environment": { … } }`, with new `scenarios` when the old ones name things that are gone. The open page follows in a few seconds. Then put the `tryIt` it gives back in your `assembly.json`.
4. A place that may serve again: name it in `tryIt.places` with a `description` and `rights`, then `workshop_keep` `{ "element": "bathroom", "sourceDir": "…" }`.

## Say what is real

To the physics, each part is its solid hull: a hole or a hollow is closed, so what it holds goes on top of it, or is a part of the model. Only a `hand` feels each part as it is. A model that stands on nothing but a hole gets `UNSURE` and a note, not `PASS`. One that stands across two things is refused: only what is right under its middle counts, and that is a limit of Workshop, not a fault of the model. At rest, a model must move by less than 2 cm and lean by less than 5° in 2.5 s with nobody near it, or its place is refused.

**Physics**: how the model and the `free` things stand, slide, tip, fall and hit, with the masses you gave, and what a `hand` does to them. **Formula**: the speed of a `launch`. **Only drawn**: `ghost` things, an `actor` (nothing stops it, and a note says when it goes through a wall), and how the light falls on the room. Of a lamp, only the light that leaves the model is worked out. Masses and frictions that you guessed are guesses: write it in the `note` of the item.
