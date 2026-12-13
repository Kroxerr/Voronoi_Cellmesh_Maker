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
  setMode: (m: 'design' | 'animate') => void;
  clearPins: () => void;
  pinOuter: () => void;
  exportVideo: () => void;
  exportFrames: () => void;
  fillSurface: () => void;
  objectChanged: () => void;
  importOBJ: () => void;
  snapShape: () => void;
  refreshAnim: () => void;
  textRegen: () => void;
  addText: (x?: number, y?: number) => void;
  convertText: () => void;
  editText: () => void;
} = {} as any;
