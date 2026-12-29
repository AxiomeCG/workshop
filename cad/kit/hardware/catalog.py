"""What the manifest says about each part: its frame, how it moves, and what to ask for in a store."""
import anchors
import moving
import setting_tool
import still

RETAILERS = {"FR": ("Leroy Merlin", "EUR"), "US": ("Home Depot", "USD"), "UK": ("B&Q", "GBP"), "DE": ("Hornbach", "EUR")}


def stores(**found):
    """`FR=(label, price)`: the price is an estimate for one piece, whatever the size of the pack."""
    return {k: dict(retailer=RETAILERS[k][0], label=label, unitPrice=price, currency=RETAILERS[k][1]) for k, (label, price) in found.items()}


def travel(motion, axis, unit, most, **nodes):
    """Each node goes by its factor times the travel, along `axis` or about it."""
    return dict(motion=motion, axis=axis, unit=unit, min=0, max=most, nodes=nodes)


def clip(build, about, **more):
    """An animation of the file. `about` tells what each node does, and `more` adds times or lengths to know."""
    return dict(build=build, about=about, more=more)


PARTS = {
    "drawer-slide-300": dict(
        name="Ball bearing drawer slide 300 mm", build=moving.drawer_slide, nominalMm=[12.5, 35, 300],
        origin="Middle of the outer rail, on its face against the side of the cabinet. The slide is 12.5 mm thick to +X and opens to +Z. For the other side, mirror it on X.",
        travel=travel("slide", [0, 0, 1], "m", 0.3, MiddleRail=0.5, InnerRail=1),
        stores=stores(
            FR=("Coulisse à billes sortie totale, L. 300 mm, H. 35 mm", 5.95), US=("12 in. Full Extension Side Mount Ball Bearing Drawer Slide", 6.5),
            UK=("Full Extension Ball Bearing Drawer Runner 300mm", 5.5), DE=("Kugelauszug Vollauszug 300 mm, Höhe 35 mm", 5.75))),
    "cup-hinge-35": dict(
        name="Concealed cup hinge 35 mm", build=moving.cup_hinge, nominalMm=[36, 61, 82],
        origin="On the pivot, 6 mm behind the inner face of the door. The door faces +Z and the cup goes into it. The side of the cabinet is at X = -5 mm, and `Arm` carries its plate.",
        travel=travel("turn", [0, 1, 0], "deg", 105, Arm=1),
        note="The file is in the frame of the door. With the cabinet still, turn the whole hinge with the door by -angle about Y, and `Arm` back by +angle. A real one has several links: this single pivot is for display, and a door on it cuts into the side of the cabinet as it opens.",
        stores=stores(
            FR=("Charnière invisible Ø 35 mm, ouverture 105°, avec embase", 2.9), US=("35 mm 105-Degree Frameless Concealed Cabinet Hinge", 3.6),
            UK=("Concealed Cabinet Hinge 35mm 105°", 2.5), DE=("Topfscharnier 35 mm, 105°, mit Montageplatte", 2.7))),
    "butt-hinge-40": dict(
        name="Brass butt hinge 40 x 30 mm", build=moving.butt_hinge, nominalMm=[40, 4.4, 30],
        origin="On the axis of the pin, which lies along X. The hinge is flat, the wood is on its +Y side, at Y = 0, and the heads of the screws are on the other.",
        travel=travel("turn", [-1, 0, 0], "deg", 180, MovingLeaf=1),
        note="0 is flat, 90 puts `MovingLeaf` up along +Y, 180 folds it onto `FixedLeaf`. At 90 it goes around the corner of a closed box. The axis is -X: in Three.js, rotation.x = -angle.",
        stores=stores(
            FR=("Charnière plate laiton 40 x 30 mm", 1.6), US=("1-1/2 in. Solid Brass Narrow Utility Hinge", 2.2),
            UK=("Solid Brass Butt Hinge 38mm", 1.5), DE=("Scharnier Messing 40 x 30 mm", 1.55))),
    "dowel-8x40": dict(
        name="Fluted birch dowel 8 x 40 mm", build=still.dowel, nominalMm=[8, 40, 8], origin="Centre of the dowel, which lies along Y.",
        stores=stores(
            FR=("Tourillon bois cannelé Ø 8 x 40 mm", 0.08), US=("5/16 in. x 1-1/2 in. Fluted Wood Dowel Pin", 0.1),
            UK=("Fluted Wooden Dowel M8 x 40mm", 0.07), DE=("Holzdübel geriffelt 8 x 40 mm", 0.07))),
    "wood-screw-4x40": dict(
        name="Zinc wood screw 4 x 40 mm", build=still.wood_screw, nominalMm=[8, 40, 8],
        origin="Centre of the head, on the face it is flush with. The point is at Y = -40 mm.",
        stores=stores(
            FR=("Vis bois tête fraisée acier zingué Ø 4 x 40 mm", 0.06), US=("#8 x 1-1/2 in. Phillips Flat Head Zinc Wood Screw", 0.09),
            UK=("Countersunk Zinc Wood Screw 4 x 40mm", 0.05), DE=("Holzschraube Senkkopf verzinkt 4 x 40 mm", 0.05))),
    "cam-lock-15": dict(
        name="Cam lock 15 mm with bolt", build=moving.cam_lock, nominalMm=[40, 12, 15],
        origin="Centre of the face of the cam, flush with the panel. The hole goes down to Y = -12 mm. The bolt runs to +X, 8 mm under the face: the middle of a 16 mm panel.",
        travel=travel("turn", [0, -1, 0], "deg", 180, Cam=1),
        note="At 0 the arrow points at the bolt, which can go in. Turning clockwise locks it. The bolt is screwed in up to its flange, 21 mm from the axis of the cam. The hole in the edge of the panel is 8 mm wide.",
        stores=stores(
            FR=("Excentrique Ø 15 mm avec goujon d'assemblage 34 mm", 0.55), US=("15 mm Cam Lock Nut with 34 mm Dowel Bolt", 0.7),
            UK=("15mm Cam Lock with 34mm Dowel", 0.5), DE=("Exzenterverbinder 15 mm mit Bolzen 34 mm", 0.5))),
    "corner-bracket-30": dict(
        name="Steel corner bracket 30 x 30 x 15 mm", build=still.corner_bracket, nominalMm=[30, 30, 15],
        origin="In the corner of the furniture: the outer faces of the bracket lie on X = 0 and Y = 0, and its wings go to +X and +Y.",
        stores=stores(
            FR=("Équerre d'assemblage acier zingué 30 x 30 x 15 mm", 0.9), US=("1-1/4 in. Zinc-Plated Corner Brace", 1.1),
            UK=("Zinc-Plated Steel Corner Bracket 30mm", 0.8), DE=("Stuhlwinkel verzinkt 30 x 30 x 15 mm", 0.75))),
    "threaded-insert-m4": dict(
        name="Brass heat-set insert M4 x 6 mm", build=still.threaded_insert, nominalMm=[6, 6, 6],
        origin="Centre of the insert, which stands along Y. It goes into the plastic towards -Y.",
        stores=stores(
            FR=("Insert fileté laiton moleté M4 x 6 mm pour impression 3D", 0.2), US=("M4 x 6 mm Brass Heat-Set Threaded Insert", 0.25),
            UK=("M4 x 6mm Brass Heat Set Insert", 0.18), DE=("Gewindeeinsatz Messing M4 x 6 mm zum Einschmelzen", 0.18))),
    "magnet-8x3": dict(
        name="Neodymium magnet 8 x 3 mm", build=still.magnet, nominalMm=[8, 3, 8], origin="Centre of the magnet, whose axis is Y.",
        stores=stores(
            FR=("Aimant néodyme rond Ø 8 x 3 mm", 0.6), US=("5/16 in. x 1/8 in. Neodymium Rare Earth Disc Magnet", 0.75),
            UK=("Neodymium Disc Magnet 8 x 3mm", 0.55), DE=("Neodym-Scheibenmagnet 8 x 3 mm", 0.55))),
    "wood-wedge-key": dict(
        name="Oak wedge key 14 x 45 x 10 mm", build=still.wedge_key, nominalMm=[14, 45, 10],
        origin="Centre of the key, which stands along Y and is driven towards -Y. The face at X = -7 mm is plumb, the one at +X leans by 5 degrees.",
        note="Kusabi: it goes through a tenon that sticks out, and pulls the joint tight without glue. Each millimeter down widens it by 0.087 mm. The mortise needs the same 5 degrees on one side.",
        stores=stores(
            FR=("Coin en chêne massif 45 x 14 x 10 mm", 0.4), US=("Solid Oak Wedge 1-3/4 in. x 9/16 in. x 3/8 in.", 0.5),
            UK=("Solid Oak Wedge 45 x 14 x 10mm", 0.4), DE=("Holzkeil Eiche massiv 45 x 14 x 10 mm", 0.4))),
    "drawbore-peg": dict(
        name="Octagonal oak drawbore peg 10 x 48 mm", build=still.drawbore_peg, nominalMm=[10, 48, 10],
        origin="Centre of the peg, which lies along Y and is driven towards -Y. The 10 mm are across the corners, which are on the X and Z axes.",
        note="It goes in a round hole of 10 mm. The hole of the tenon is 1 to 2 mm nearer to the shoulder: the tip finds it, and the peg pulls the joint shut.",
        stores=stores(
            FR=("Cheville chêne massif Ø 10 x 48 mm pour tenon et mortaise", 0.35), US=("3/8 in. x 2 in. Oak Drawbore Peg", 0.45),
            UK=("Oak Drawbore Peg 10 x 48mm", 0.35), DE=("Holznagel Eiche 10 x 48 mm", 0.35))),
    "molly-anchor-m5": dict(
        name="Hollow wall anchor M5 x 45 mm", build=anchors.molly, nominalMm=[15, 15, 52.4],
        origin="Centre of the back of the collar, on the visible face of the board. The body goes into the wall towards -Z, down to Z = -45 mm, and the head of the screw is on +Z.",
        clip=clip(
            anchors.molly_clip,
            dict(
                NutCone="Slides by 28 mm along +Z: its far end goes from Z = -45 to -17 mm.",
                WingFront="WingFront0 to 3 turn by 92.3 degrees about +X of their `Wing`, on the end of the sleeve. Their feet slip inwards by 1.1 mm.",
                WingRear="WingRear0 to 3 stand on the nut and turn the other way, by 87.6 degrees.",
                Screw="Comes out with the nut by 28 mm, then turns back in, down to the collar: it ends 3 mm deeper than it starts."),
            pulledAt=0.7, screwBackAt=0.7667),
        mount=dict(drillMm=10, boardMm=12.5, spreadMm=36),
        note="For a board of 12.5 mm: the knees of the wings end on its back. Play the clip once and hold its last frame. The path of the wings is a four-bar, so read it from the clip instead of blending its two ends. The screw is drawn backed out by 3 mm, as for the pliers of `molly-setting-tool`, which share this origin: they pull 14 mm at a time, two squeezes for the whole 28. Open, it is 36 mm across: that follows from 28 mm of travel with stiff wings.",
        stores=stores(
            FR=("Cheville métallique à expansion type Molly M5 x 45 mm, plaque 13 mm", 0.55), US=("3/16 in. Hollow Wall Anchor for 1/2 in. Drywall", 0.7),
            UK=("M5 x 45mm Hollow Wall Anchor", 0.5), DE=("Metall-Hohlraumdübel M5 x 45 mm", 0.55))),
    "fischer-duopower-8": dict(
        name="Nylon wall plug 8 x 40 mm with screw 5 x 45 mm", build=anchors.plug, nominalMm=[9.6, 9.6, 79.2],
        origin="Centre of the rim, flush with the face of the wall. The plug goes into it towards -Z, down to Z = -40 mm.",
        clip=clip(
            anchors.plug_clip,
            dict(
                Screw="Goes in by 36 mm along -Z and turns clockwise. It ends with its head on the rim and its point 5 mm past the plug.",
                Jaw0="Turns about X at the end of the sleeve: its tip goes out by 1.8 mm, once the screw touches it.",
                Jaw1="The same on the other side. It rests half a turn about Z away from `Jaw0`."),
        ),
        mount=dict(drillMm=8),
        note="The screw is drawn ready to go in, 36 mm out. Without it, hide the node `Screw`. In a full wall the plug swells less than shown: the 1.8 mm are for a hollow one.",
        stores=stores(
            FR=("Cheville nylon bi-matière Ø 8 x 40 mm", 0.2), US=("5/16 in. x 1-5/8 in. Two-Component Nylon Wall Plug", 0.3),
            UK=("Two-Component Nylon Wall Plug 8 x 40mm", 0.18), DE=("Zweikomponenten-Dübel 8 x 40 mm", 0.18))),
    "lag-bolt-stud": dict(
        name="Zinc lag screw 6 x 70 mm with washer", build=anchors.lag_screw, nominalMm=[18, 18, 75.6],
        origin="Centre of the back of the washer, on the face it is tightened against. The screw goes towards -Z, down to Z = -70 mm. Its head is 10 mm across the flats.",
        mount=dict(drillMm=4),
        note="For a wooden stud or a rail. To drive it, turn the whole part clockwise about Z and move it 2.8 mm along -Z per turn.",
        stores=stores(
            FR=("Tirefond tête hexagonale acier zingué Ø 6 x 70 mm avec rondelle", 0.35), US=("1/4 in. x 2-3/4 in. Zinc Hex Head Lag Screw with Washer", 0.5),
            UK=("Zinc Coach Screw 6 x 70mm with Washer", 0.3), DE=("Schlüsselschraube verzinkt 6 x 70 mm mit Scheibe", 0.3))),
    "molly-setting-tool": dict(
        name="Setting pliers for hollow wall anchors", build=setting_tool.setting_tool, nominalMm=[21.8, 141, 108.12],
        origin="Centre of the nose, on the visible face of the board: the same origin as `molly-anchor-m5`, whose collar fits in the nose and whose screw sits in the fork. The handles hang towards -Y.",
        clip=clip(
            setting_tool.squeeze_clip,
            dict(
                Lever="Turns by 28 degrees about +X, towards the fixed handle.",
                PullRod="Slides by 14 mm along +Z, as the arm of the lever drives it. A red band comes out of the back at the end of the stroke."),
        ),
        note="One squeeze pulls the anchor by 14 mm, half of its travel. Play the clip backwards to let go. The pliers are put on from below, at the start of `Expand`, and are off before its screw goes back in.",
        stores=stores(
            FR=("Pince à expansion pour chevilles métalliques type Molly", 24.9), US=("Hollow Wall Anchor Setting Tool", 27.0),
            UK=("Hollow Wall Anchor Setting Tool", 17.0), DE=("Montagezange für Metall-Hohlraumdübel", 22.0))),
}
