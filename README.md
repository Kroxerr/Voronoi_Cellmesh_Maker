# Cellmesh

A browser tool for building Voronoi and retopology-style cell meshes for visual identity work: textures, patterns, type treatments and exportable artwork.

## Use it

Open **https://kroxerr.github.io/Voronoi_Cellmesh_Maker/** in a recent Firefox, Chrome or Edge. Nothing to install.
The site redeploys automatically every time `main` changes.

- **Save** (Ctrl+S) downloads a `.cellmesh` project file. Open it again with **Open project…** or drop it on the window.
- **Export** downloads SVG or PNG files.

### Optional desktop app

The same code can be packaged as a Windows app with Tauri (native save dialogs, recent files).
Run the **Build Windows app (optional)** workflow from the Actions tab; the installer appears under the
[latest release](../../releases/tag/latest). It isn't code-signed, so Windows SmartScreen asks you to confirm: **More info → Run anyway**.

## Features

- Paint points with a brush: **Scatter** fills the brush area at an even spacing, **Line** follows the stroke. Pen pressure sets the brush size.
- Colour groups: pick a colour before painting each area; hide, rename, recolour or move selected points between colours
- The mesh only grows where you paint: points connect to nearby neighbours (**Reach**), thin triangles are cut, and triangles merge into quads and pentagons, so faces are always 3, 4 or 5-sided
- Optional bridges join separate clusters
- Eraser with strength (thins an area instead of clearing it) and a push tool that drags points along
- Circles on every point: grow until touching (with a minimum gap), fit to spacing, fixed or sized by links; coloured by group, single colour or gradient, with blend modes
- Markers on vertices: painted with the marker brush or scattered at random, as squares, circles, other shapes or a custom SVG, filled or outlined, with optional vertex numbers in a font you load (kept in your browser only, never uploaded)
- Lines and filled faces, with corner rounding and gaps on faces
- Looks: Wire, Network, Nodes, Packed, Cells, Ink (they change the style and keep your colours)
- **Text**: the Text tool (T) writes text that becomes the mesh as you type. Click the canvas to start a text box, click text to edit it, drag it to move it. Points run along the letter outlines (corners first, so letters stay crisp) and fill the insides; lines that would jump between letters or into counters are cut. Font (built-in Inter, system fonts or your own file), weight, italic, size, line height, letter spacing and alignment; outline/inside spacing, inset and seed for the points. Paint extra points on a text object as usual, or **Convert to mesh** to art-direct every point
- **Objects**: a document holds 2D meshes, text, 3D shapes and image meshes stacked like layers. Each object has its own points, colours, look and motion; hide, rename, reorder (drag), duplicate or delete them
- **3D shapes**: sphere, cube, torus, icosahedron, cylinder or an imported OBJ. Paint, erase, push and mark points on the surface and the mesh wraps around it (tri/quad/pentagon faces, measured on the surface). Orbit tool (O) to turn it, Shift+drag to move, Alt+scroll to resize; tilt, turn, roll, perspective and size in the panel. **Fill surface** covers the whole model. A flat-shaded model shows while editing as a guide and never exports. Lines, circles and faces hidden behind the model follow **Culled opacity** (0 hides them)
- **Image meshes**: import a picture (or drop one on the window) and pick its **Brightest** or **Darkest** areas. A threshold turns it into a black-and-white mask (preview it as a tint or in black and white), and points spread over the mask with an even spacing, optionally denser where the tone is strongest and traced along the outlines first. The points are ordinary points afterwards: select and drag, add, paint, erase and push them to art direct the mesh. Turn off **Update points automatically** to keep your edits while trying settings. Circles can be sized by the image tone and circles, lines and faces coloured from the picture; **Include image in export** puts the photo under the mesh in PNG and SVG
- **Animate** mode freezes each object's design and loops seamlessly. Motions: **Signal** (pulses travel along the lines and light them up), **Build** (lines draw in from start points, hold, retract), **Edge flow** (highlights slide along edge loops), **Step** (joints jump on a beat with snappy easing) and **Drift** (the original organic motion). Pins are start points for Signal and Build and hold points still for Step and Drift. Export one loop as WebM video or as PNG frames in a zip (transparent background kept)
- Custom colour picker with Hex/RGB/HSB, document and recent colours, and an eyedropper (click the artwork in Firefox)
- Export SVG (each object a group, with faces, lines, circles and markers as layers, and a separate `-culled` group for parts hidden behind 3D shapes) and PNG; save and open `.cellmesh` projects (older single-mesh projects open as one 2D object)
- Runs in the browser; optional Windows desktop build

The earlier full-canvas version (Voronoi cells, shape masks, tears, pixel mode) is in the git history at commit `3c91951`.

## Development

Requires Node 22+. The desktop build also needs Rust (stable) with the Tauri prerequisites.

```bash
npm install
npm run tauri dev     # run the desktop app with hot reload
npm run dev           # run the web app at http://localhost:1420
npm run tauri build   # build the installer locally
```

Code layout:

| Path | What lives there |
| --- | --- |
| `src/state.ts` | Document state, objects (loaded one at a time into the live fields), undo |
| `src/core/graph.ts` | Local mesh from points: reach filter, sliver cut, quad/pentagon merging, bridges, relax; surface triangulation for 3D |
| `src/core/imagemask.ts` | Image objects: picture analysis, black-and-white mask, spreading points over it |
| `src/core/space.ts` | 3D shapes, OBJ import, view transform, ray picking, depth buffer for culling |
| `src/text.ts` | Text objects: glyph mask, outline and inside points, cutting lines between letters, text fonts |
| `src/brush.ts` | Even-spacing point painting (scatter and line), eraser, push, markers; the same on 3D surfaces |
| `src/engine.ts` | Build → view (3D) → look pipeline: circle sizes and colours, faces, lines, culled parts |
| `src/geom.ts` | Face insets and rounded corners |
| `src/anim.ts` | Animate mode: rest pose, pins, Signal / Build / Edge flow / Step / Drift |
| `src/animexport.ts` | WebM recording and PNG-frame zip export |
| `src/render.ts` | Canvas drawing for the viewport (with the shaded 3D model) and PNG export |
| `src/exporter.ts` | SVG export |
| `src/ui/` | Start screen, top bar, tools, properties panel, colour groups, gradient editor |
| `src-tauri/` | Desktop shell: native dialogs and file IO |
