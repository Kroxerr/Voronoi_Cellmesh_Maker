// Late-bound actions so UI modules can call each other without import cycles.
export const A: {
  setTool: (t: string) => void;
  refreshHint: () => void;
  example: () => void;
  clearPoints: () => void;
  exportSVG: () => void;
  exportPNG: () => void;
  copySVG: () => void;
  resizeArtboard: (w: number, h: number) => void;
  syncInspector: () => void;
  fit: () => void;
} = {} as any;
