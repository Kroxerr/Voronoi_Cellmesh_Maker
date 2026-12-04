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
- Looks: Wire, Network, Nodes, Packed, Cells, Ink
- **Animate** mode: the designed mesh freezes and its joints drift on a smooth motion field that loops seamlessly. Pin points to hold them still (movement fades in around pins); set loop length, speed, movement, wave size, joint wobble, breathing and circle pulse. Export one loop as WebM video or as PNG frames in a zip (transparent background kept)
- Export SVG (layered) and PNG; save and open `.cellmesh` projects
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
| `src/core/graph.ts` | Local mesh from points: reach filter, sliver cut, quad/pentagon merging, bridges, relax |
| `src/brush.ts` | Even-spacing point painting (scatter and line), eraser |
| `src/engine.ts` | Build → look pipeline: circle sizes and colours, faces, lines |
| `src/geom.ts` | Face insets and rounded corners |
| `src/anim.ts` | Animate mode: freezing the rest pose, pins, looping motion field |
| `src/animexport.ts` | WebM recording and PNG-frame zip export |
| `src/render.ts` | Canvas drawing for the viewport and PNG export |
| `src/exporter.ts` | SVG export |
| `src/ui/` | Start screen, top bar, tools, properties panel, colour groups, gradient editor |
| `src-tauri/` | Desktop shell: native dialogs and file IO |
