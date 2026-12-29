# Workshop kit

A dummy, a hand and six tools, as GLB files that the agent can put in any scene. These scripts draw them and write `public/kit`. Everything is original and under the MIT license.

```sh
pip install numpy scipy trimesh embreex manifold3d pygltflib pillow playwright
python cad/kit/build.py                       # public/kit, about 30 s
python cad/kit/check.py                       # must print PASS on every line
playwright install chromium-headless-shell
python cad/kit/sheet.py                       # docs/kit-preview.png, needs node_modules
```

`build.py jigsaw` builds one file only. The same scripts and packages give the same bytes.

| File | Role |
| --- | --- |
| `solid.py` | Solids with exact normals: extrusions, turned and lofted shapes, booleans |
| `gltf.py` | Nodes, the shared materials, the GLB writer |
| `hidden.py` | Drops the triangles that nobody can see |
| `anim.py`, `figure/`, `hand.py` | The two actors: bones, shells and clips |
| `tools/` | One file per tool, and `common.py` for the battery, screws, seams and vents |

## Use

`public/kit/manifest.json` has what a scene needs. Units are meters, +Y is up.

- **Tools** act at their origin. `motions` says how each node moves, and on which axis. `anchors.sole` and `anchors.table` give the height of the wood under a saw.
- **Actors** look to +Z. `anchors` gives the points they touch: a seat, a handle, the side they shove. Put the piece there, or scale the actor to fit the piece.
- **Clips** with `loop: true` end as they begin. Play the others once and hold the last frame. `Push` loops, but play it once when a real push follows: the hands arrive after 1.1 s.

## Known limits

- `Sit` is for a seat 0.45 m high. That is where the body touches the seat: the bone of the hips is 0.16 m higher.
- When a hip bends, the shell of the thigh goes into the pelvis, by 430 cm³ seated and 719 cm³ on one knee. It does not show from outside.
- In `Push`, the fingers go up to 0.49 m. They stick out over a lower side.
- The dummy has no finger bones. Use the hand for close views.
- The right shells of the dummy are the left ones under a node with a scale of −1 on X. Three.js reads that well. Other programs may need it applied first.
