# Nightstand CAD

| File | Role |
| --- | --- |
| `nightstand.classcad.js` | The parametric ClassCAD build. Run it in an empty drawing with the MCP tool `run_script`. |
| `nightstand.native.glb` | The GLB saved by ClassCAD (`angleTol` 4, `chordHeightTol` 0.02), drawer closed. |
| `bundle.py` | Splits that GLB into `parts/*.glb` and writes `assembly.json`. |
| `verify.py` | Checks schema, meshes, bounds, masses, collisions and assembly paths. |

```sh
pip install numpy trimesh manifold3d jsonschema
python cad/bundle.py
python cad/verify.py
```

After a change in ClassCAD, save the GLB again and update `VOLUME` in `bundle.py` with the volumes ClassCAD reports.

## Known limits

- `nightstand.ofb` and `nightstand.step` are missing. ClassCAD refuses both exports on the Free plan. Open the drawing on a plan that allows them, or run the script there, then save both files into `public/demos/nightstand/`.
- The assembly has 15 parts: 10 in the carcass and 5 in the drawer.
- The sides have no groove. The back panel is 384 mm wide, which is exactly the inner width, so a groove would stay empty.
- Slides, dowels and screws are in the BOM only. They are not modelled.
- The 240 mm travel is the constant `STROKE` in the script, because ClassCAD slider limits take numbers only.
- The part GLBs carry no normals, so that shared corners keep each mesh watertight.
