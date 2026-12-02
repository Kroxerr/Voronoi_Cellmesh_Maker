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

- Runs in the browser; optional Windows desktop build
- New-canvas screen with size presets and custom sizes, starting from a blank white canvas
- Point tools: select / marquee, move, add, spray brush, eraser, tear, shape pen, pan
- Two topologies: Voronoi cells with a max-sides limit (collapse ↔ split) and quad-dominant mesh with pentagons
- Lloyd relaxation (Order) and Chaos sliders, vertex relax
- Shape masks: circles, polygons, stars, rings, blobs, text, drawn shapes, SVG and image files, with cut or whole-cell modes and outline-aligned cells
- Tears and scattered holes
- Corner rounding, cell gaps and gap fill
- Fill and line colouring by density, linear / radial gradient, noise, random or side count, with an OKLab gradient editor
- Pixel art mode
- Export SVG (layered) and PNG; save and open `.cellmesh` projects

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
| `src/core/mesh.js` | Point generation, Lloyd relaxation, Voronoi side limiting, quad meshing |
| `src/engine.ts` | Build → filter → colour pipeline, pixel rasteriser |
| `src/mask.ts` | Shape masks and outline sampling |
| `src/render.ts` | Canvas drawing for the viewport and PNG export |
| `src/exporter.ts` | SVG export |
| `src/ui/` | Start screen, top bar, tools, inspector, gradient editor |
| `src-tauri/` | Desktop shell: native dialogs and file IO |
