import { defineConfig } from 'vite';

// Relative base so the same build works on GitHub Pages (served from /Voronoi_Cellmesh_Maker/)
// and inside the optional desktop shell. Tauri expects a fixed dev port.
export default defineConfig({
  base: './',
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_'],
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
});
