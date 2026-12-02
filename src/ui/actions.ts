// Late-bound actions so UI modules can call each other without import cycles.
export const A: {
  generate: (append: boolean) => void;
  setTool: (t: string) => void;
  bake: () => void;
  clearTears: () => void;
  clearPoints: () => void;
  pickShapeFile: () => void;
  onShapeKind: () => void;
  exportSVG: () => void;
  exportPNG: () => void;
  copySVG: () => void;
  resizeArtboard: (w: number, h: number) => void;
  syncInspector: () => void;
  fit: () => void;
} = {} as any;
