// Right-hand properties panel, built from a schema. Each control writes S.P and invalidates the right pipeline stage.
import { S, inval, touch, emit, snapshot, addGroup, is3D, makeObject, addObject, setActive, syncObj, withObject, clone, Obj, BUILD, LOOK, PAINT } from '../state';
import { objModel, invalAll } from '../engine';
import { SHAPES3, parseOBJ } from '../core/space';
import { snapToModel } from '../brush';
import { popupMenu } from './dom';
import { clamp } from '../color';
import { h, icon, toast } from './dom';
import { gradientEditor } from './gradient';
import { curveEditor } from './curve';
import { labelFont, useFontFile, forgetFont, parseSvg } from '../markers';
import { pickFile } from '../platform';
import { prepareImage, fitImage, imageReady, generateImagePoints } from '../core/imagemask';
import { prepareSvg, fitSvg } from '../core/svglayer';
import { A } from './actions';
import { TEXT_FONTS, fontLabel, loadTextFont, regenText, moveLoaded } from '../text';
import { colorInput } from './colorpicker';

const P: any = S.P;
const B = BUILD, LK = LOOK, PT = PAINT;
const usesGrad = () => P.cColorMode === 'gradient' || P.lColorMode === 'gradient' || P.fFill === 'gradient';
const styled = () => P.round > 0 || P.inset > 0;
const COLOR_MODES = [['group', 'Colour group'], ['solid', 'Single colour'], ['gradient', 'Gradient'], ['image', 'Image colour']];
/** Options that only make sense on image objects. */
const IMG_ONLY = new Set(['image', 'tone']);
const isImg = () => S.obj.kind === 'img';
/** Mask and spacing changes spread the points again (when Update points automatically is on). */
const regen = () => { if (P.iAuto) A.regenImage(true); };

/** Look presets. They change the style (what's shown, sizes, widths) but keep your colours, colour modes and background.
 *  Looks with single-colour dots take the line colour for them, so the dots always show on your background. */
export const PRESETS: { name: string; tip: string; dotsMatchLines?: boolean; set: Record<string, any> }[] = [
  { name: 'Wire', tip: 'Mesh lines only', set: { lOn: true, lWidth: 1.6, lAlpha: 0.95, cOn: false, fFill: 'none', round: 0, inset: 0 } },
  { name: 'Network', tip: 'Wireframe with nodes and bridges between clusters', dotsMatchLines: true, set: { lOn: true, lWidth: 1.4, lAlpha: 0.95, cOn: true, cSizeMode: 'fixed', cSize: 4, cVar: 0, cColorMode: 'solid', cAlpha: 1, cBlend: 'source-over', cRing: 0, cOrder: 'above', fFill: 'none', round: 0, inset: 0, bridges: true } },
  { name: 'Nodes', tip: 'Circles in the colour-group colours on every point, with a thin mesh', set: { lOn: true, lWidth: 1.2, lAlpha: 0.85, cOn: true, cSizeMode: 'fit', cFit: 0.95, cVar: 0.4, cColorMode: 'group', cAlpha: 0.92, cBlend: 'source-over', cRing: 0, cOrder: 'below', fFill: 'none', round: 0, inset: 0 } },
  { name: 'Packed', tip: 'Circles grow until they touch, with a small gap', set: { lOn: true, lWidth: 1, lAlpha: 0.7, cOn: true, cSizeMode: 'pack', cGap: 4, cGrowVar: 0.35, cMaxR: 0, cColorMode: 'group', cAlpha: 1, cBlend: 'source-over', cRing: 0, cOrder: 'below', fFill: 'none', round: 0, inset: 0 } },
  { name: 'Cells', tip: 'Filled faces with rounded corners and gaps', set: { lOn: false, cOn: false, fFill: 'group', fAlpha: 1, round: 0.55, roundMax: 60, inset: 6 } },
  { name: 'Ink', tip: 'Crisp lines with small dots on top', dotsMatchLines: true, set: { lOn: true, lWidth: 1.25, lAlpha: 1, cOn: true, cSizeMode: 'fixed', cSize: 3, cVar: 0, cColorMode: 'solid', cAlpha: 1, cBlend: 'source-over', cRing: 0, cOrder: 'above', fFill: 'none', round: 0, inset: 0 } },
];
export function applyPreset(i: number) {
  const set = PRESETS[i].set, rebuild = 'bridges' in set && set.bridges !== P.bridges;
  Object.assign(P, set);
  if (PRESETS[i].dotsMatchLines) P.cColor = P.lColor;
  syncInspector(); inval(rebuild ? BUILD : LOOK); touch();
}

type Item = Record<string, any>;

/** Hover descriptions for settings that don't carry their own `title`. */
const TIPS: Record<string, string> = {
  bg: 'Colour behind everything. Exported unless the background is transparent.',
  transparent: 'Leave the background empty in PNG and SVG exports.',
  cvOut: 'Paint and place points beyond the canvas edge, and see everything there. The canvas edge shows as an outline. Exports still contain only what is inside the canvas.',
  cvShow: 'Show what you have made outside the canvas. Only changes the editor view; it is never exported.',
  cvAlpha: 'How solid everything outside the canvas looks, so you can tell it apart from what gets exported. Only changes the editor view.',
  bMode: 'Scatter fills the brush circle evenly. Line drops points along your stroke.',
  bPressure: 'With a pen, pressing harder paints a bigger area.',
  eraseSize: 'Diameter of the eraser, in px.',
  pushSize: 'Diameter of the push tool, in px.',
  pushStrength: 'How far points follow your drag. 100 moves them as far as you drag.',
  mergeChaos: 'Randomness in which triangles merge, so quads and pentagons are spread less evenly.',
  crossGroups: 'Off keeps each colour’s mesh separate from the others.',
  bridges: 'Joins separate clusters with their shortest connections.',
  seed: 'Changes the random choices (merging, random markers) without moving any points.',
  cOn: 'Draw a circle on every point.',
  cSizeMode: 'How circle sizes are set: grow until they touch, a share of the gap to the nearest point, one fixed radius, or bigger with more connections.',
  cSize: 'Circle radius in px. On 3D shapes, circles further away get smaller.',
  cVar: 'Random size differences between circles.',
  cColorMode: 'Colour each circle by its point’s colour group, with one colour, or with the gradient below.',
  cColor: 'Fill colour of every circle.',
  cAlpha: 'Circle opacity.',
  cBlend: 'How circles mix with what’s underneath them.',
  cOrder: 'Draw circles underneath the lines or on top of them.',
  lOn: 'Draw the mesh lines.',
  lColorMode: 'One colour for all lines, a blend of the colour groups at both ends, or the gradient below.',
  lColor: 'Colour of the lines, and of face outlines when faces are rounded or have gaps.',
  lWidth: 'Line thickness in px.',
  lAlpha: 'Line opacity.',
  lBridgeDash: 'Draw the bridges between clusters as dashed lines.',
  fFill: 'Fill the 3, 4 and 5-sided faces: by colour group, with one colour, or with the gradient.',
  fColor: 'Fill colour of every face.',
  fAlpha: 'Face opacity.',
  round: 'Rounds the corners of each face. Lines then follow the rounded outlines.',
  roundMax: 'Largest corner radius, in px.',
  inset: 'Space between neighbouring faces, in px.',
  mkOn: 'Shapes on vertices, optionally numbered.',
  mkPlace: 'Only the points you mark with the marker brush, a random share of points, or both.',
  mkShape: 'The marker shape, or your own SVG.',
  mkSize: 'Marker size in px.',
  mkFill: 'Fill the marker shape.',
  mkFillColor: 'Marker fill colour.',
  mkStroke: 'Marker outline thickness in px. 0 for none.',
  mkStrokeColor: 'Marker outline colour.',
  mkNum: 'Number each marker by the order its point was painted.',
  mkNumColor: 'Colour of the numbers.',
  mkNumSize: 'Number size relative to the marker.',
  mkWeight: 'Font weight of the numbers.',
  mkRotateNum: 'Numbers tilt along with their shape.',
  gradSrc: 'What the gradient follows across the mesh.',
  showHandles: 'Show every point as a dot while editing. Never exported.',
  exportScale: 'Size multiplier for exported images: 2 doubles the pixels.',
  shape: 'The model the points are painted on. Changing it moves the points onto the new shape.',
  oRx: 'Tilts the shape toward or away from you. Ctrl+right-drag on the canvas turns it freely.',
  oRy: 'Spins the shape left or right. Ctrl+right-drag on the canvas turns it freely.',
  oRz: 'Rolls the shape around the viewing direction.',
  oSize: 'Size of the shape on the canvas, in px. Alt+scroll on the canvas also resizes.',
  oX: 'Horizontal position of the shape’s centre on the canvas.',
  oY: 'Vertical position of the shape’s centre on the canvas.',
  m3Alpha: 'Opacity of the guide model while editing.',
  aMode: 'The kind of motion for this object. Each object can have its own.',
  aLoop: 'Length of one seamless loop, in seconds.',
  aWidth: 'Length of each pulse, as a share of the time between pulses.',
  aDensity: 'Share of the edge loops that carry a highlight.',
  aOvershoot: 'Joints overshoot a little and settle, instead of stopping dead.',
  aHi: 'Colour of lit lines and joints.',
  aSeed: 'Changes this motion’s random choices.',
  aFps: 'Frames per second of exported video and frames.',
  aJitter: 'Each joint also wobbles on its own, on top of the shared waves.',
  aBreath: 'The whole mesh swells and shrinks around the pins, or around its centre with no pins.',
  aPulse: 'Circles grow and shrink a little, each at its own moment.',
};
const SCHEMA: { id: string; title: string; closed?: boolean; mode?: string; kind?: string; items: Item[] }[] = [
  { id: 'objects', title: 'Objects', mode: 'both', items: [{ t: 'objects' }] },
  { id: 'anim', title: 'Animation', mode: 'animate', items: [
    { t: 'select', k: 'aMode', label: 'Motion', opts: [['signal', 'Signal'], ['build', 'Build'], ['flow', 'Edge flow'], ['push', 'Push'], ['step', 'Step'], ['drift', 'Drift'], ['none', 'None']], dirty: LK, after: () => A.refreshAnim() },
    { t: 'note', html: 'Pulses travel along the lines from start points and light up joints as they pass. The mesh itself stays still.', show: () => P.aMode === 'signal' },
    { t: 'note', html: 'Joints arrive one by one from the start points. Each one overshoots and tugs the lines around it, so the structure wobbles and settles as it builds. It holds, then lets go from the outside in.', show: () => P.aMode === 'build' && P.aArrive !== 'draw' },
    { t: 'note', html: 'Lines draw themselves in from the start points, joints pop in, everything holds, then retracts.', show: () => P.aMode === 'build' && P.aArrive === 'draw' },
    { t: 'note', html: 'Highlights slide along edge loops: rows of lines that run straight through joints with four connections.', show: () => P.aMode === 'flow' },
    { t: 'note', html: 'Joints jump to new spots on a beat with snappy easing, then hold.', show: () => P.aMode === 'step' },
    { t: 'note', html: 'Balls travel along a path and split the mesh like a zip opening. Lines crossing the path come apart and their joints are pushed to either side, where they stay. Joints bump their neighbours aside rather than piling up. At the end everything eases back together. Draw the path with the <b>Path</b> tool (D).', show: () => P.aMode === 'push' },
    { t: 'note', html: 'The original organic motion: joints drift on smooth waves.', show: () => P.aMode === 'drift' },
    { t: 'note', html: 'The mesh holds still. On a 3D shape, use <b>Rotation</b> below to turn it.', show: () => P.aMode === 'none' },
    { t: 'buttons', items: [['Path tool', () => A.setTool('path')], ['Straight path', () => { P.aPath = []; inval(LK); touch(); syncInspector(); }]], show: () => P.aMode === 'push' },
    { t: 'note', id: 'pinNote', html: '', show: () => P.aMode !== 'flow' && P.aMode !== 'none' },
    { t: 'buttons', items: [['Pin tool', () => A.setTool('pin')], ['Pin outline', () => A.pinOuter()], ['Clear pins', () => A.clearPins()]], show: () => P.aMode !== 'flow' && P.aMode !== 'none' },
    { t: 'range', k: 'aLoop', label: 'Loop length', min: 1, max: 30, step: 0.5, unit: 's', dirty: LK },
    { t: 'range', k: 'aCycles', label: 'Speed', min: 1, max: 6, step: 1, dirty: LK, show: () => P.aMode !== 'push' && P.aMode !== 'none', title: 'Repeats per loop. Higher is faster and still loops seamlessly.' },
    // push
    { t: 'range', k: 'aAngle', label: 'Direction', min: -180, max: 180, step: 1, unit: '°', dirty: LK, show: () => P.aMode === 'push' && !(P.aPath && P.aPath.length >= 2), title: 'Direction of the straight path through the middle of the mesh. Draw a path with the Path tool for any route.' },
    { t: 'range', k: 'aBallR', label: 'Ball size', min: 10, max: 800, step: 1, dirty: LK, show: () => P.aMode === 'push', title: 'Radius of each ball’s push field, in px.' },
    { t: 'range', k: 'aBalls', label: 'Balls', min: 1, max: 8, step: 1, dirty: LK, show: () => P.aMode === 'push', title: 'Balls follow each other along the path.' },
    { t: 'range', k: 'aTravel', label: 'Pass time', min: 0.1, max: 0.8, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'push', title: 'Share of the loop the balls take to cross. The mesh then holds still until it returns.' },
    { t: 'range', k: 'aBack', label: 'Return time', min: 0.05, max: 0.7, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'push', title: 'Share of the loop, at the end, in which the joints ease back to where you designed them and the lines reconnect.' },
    { t: 'select', k: 'aBallShow', label: 'Ball', opts: [['none', 'Hidden'], ['fill', 'Filled'], ['outline', 'Outline']], dirty: LK, show: () => P.aMode === 'push', title: 'Show the pushing balls in the animation and its exports.' },
    { t: 'color', k: 'aBallColor', label: 'Ball colour', dirty: LK, show: () => P.aMode === 'push' && P.aBallShow !== 'none' },
    { t: 'range', k: 'aBallLine', label: 'Outline width', min: 0.5, max: 60, step: 0.5, dirty: LK, show: () => P.aMode === 'push' && P.aBallShow === 'outline', title: 'Width of the ball’s outline, in px. It sits inside the ball’s edge.' },
    { t: 'range', k: 'aBallAlpha', label: 'Ball opacity', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'push' && (P.aBallShow !== 'none' || !!P.aBallSvg) },
    { t: 'ballicon', show: () => P.aMode === 'push' },
    { t: 'color', k: 'aBallIconColor', label: 'Icon colour', dirty: LK, show: () => P.aMode === 'push' && !!P.aBallSvg },
    { t: 'range', k: 'aBallIconSize', label: 'Icon size', min: 0.05, max: 1.5, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'push' && !!P.aBallSvg, title: 'Size of the icon compared with the ball’s width.' },
    { t: 'range', k: 'aBreak', label: 'Break lines at', min: 1.05, max: 5, step: 0.05, unit: '×', dirty: LK, show: () => P.aMode === 'push', title: 'Lines that cross the ball’s path always come apart. Other lines also break when stretched past this multiple of their designed length.' },
    { t: 'check', k: 'aCollide', label: 'Joints bump each other', dirty: LK, show: () => P.aMode === 'push', title: 'Circles (or joints) push each other apart, so pushed points spread out instead of collapsing into one spot.' },
    { t: 'range', k: 'aGap', label: 'Bump gap', min: 0, max: 40, step: 0.5, dirty: LK, show: () => P.aMode === 'push' && P.aCollide, title: 'Space kept between bumping circles, in px.' },
    // signal
    { t: 'range', k: 'aSources', label: 'Start points', min: 1, max: 12, step: 1, dirty: LK, show: () => (P.aMode === 'signal' || P.aMode === 'build') && !S.points.some((p) => p.pin), title: 'Where pulses start when nothing is pinned. Pinned points are the start points otherwise.' },
    { t: 'range', k: 'aWidth', label: 'Pulse length', min: 0.03, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'signal' },
    { t: 'range', k: 'aSpread', label: 'Travel time', min: 0.1, max: 4, step: 0.05, unit: '×', dirty: LK, show: () => P.aMode === 'signal', title: 'How long a pulse takes to cross the mesh, in repeats. Above 1, several pulses are on their way at once.' },
    // build
    { t: 'select', k: 'aArrive', label: 'Joints', opts: [['grow', 'Grow out'], ['drop', 'Drop into place'], ['fly', 'Fly in'], ['draw', 'Draw lines (classic)']], dirty: LK, show: () => P.aMode === 'build', title: 'Grow out: each joint shoots out of the one before it. Drop: joints fall from above and bounce into place. Fly in: they come in from all around and snap together. Classic: the earlier trim-path draw-in, no physics.' },
    { t: 'buttons', items: [['Elastic', () => buildFeel(0.75, 0.7, 1.6)], ['Mechanical', () => buildFeel(0.45, 0.18, 4.2)], ['Jelly', () => buildFeel(1, 0.9, 1.1)]], show: () => P.aMode === 'build' && P.aArrive !== 'draw' },
    { t: 'range', k: 'aTug', label: 'Tug', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'build' && P.aArrive !== 'draw', title: 'How hard each arriving joint pulls on its lines, and through them on the rest of the structure.' },
    { t: 'range', k: 'aBounce', label: 'Bounce', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'build' && P.aArrive !== 'draw', title: 'Low settles straight away like a mechanism clicking in. High wobbles a while like jelly.' },
    { t: 'range', k: 'aSnapHz', label: 'Spring speed', min: 0.5, max: 5, step: 0.1, unit: ' Hz', dirty: LK, show: () => P.aMode === 'build' && P.aArrive !== 'draw', title: 'How fast joints spring into place. High is snappy and mechanical, low is slow and floaty.' },
    { t: 'curve', show: () => P.aMode === 'build' },
    { t: 'range', k: 'aHold', label: 'Hold', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'build', title: 'Share of the loop the finished mesh stays on screen.' },
    { t: 'range', k: 'aEdgeDur', label: 'Line draw time', min: 0.02, max: 0.9, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'build', title: 'How long each line takes to draw. Short is a crisp sweep, long overlaps more. With physics, the line a joint grows along always stretches out with it.' },
    // flow
    { t: 'range', k: 'aDensity', label: 'Loops lit', min: 0.02, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'flow' },
    { t: 'range', k: 'aTail', label: 'Trail length', min: 0.5, max: 30, step: 0.5, dirty: LK, show: () => P.aMode === 'flow', title: 'In lines.' },
    // step
    { t: 'range', k: 'aBeats', label: 'Beats', min: 1, max: 16, step: 1, dirty: LK, show: () => P.aMode === 'step', title: 'Moves per repeat.' },
    { t: 'range', k: 'aShare', label: 'Joints moving', min: 0.02, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'step', title: 'Share of joints that move on each beat.' },
    { t: 'range', k: 'aSnap', label: 'Move time', min: 0.05, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'step', title: 'Share of each beat spent moving. The rest holds still.' },
    { t: 'check', k: 'aOvershoot', label: 'Overshoot and settle', dirty: LK, show: () => P.aMode === 'step' },
    // step + drift
    { t: 'range', k: 'aAmp', label: 'Distance', min: 0, max: 150, step: 0.5, dirty: LK, show: () => P.aMode === 'step' || P.aMode === 'drift', title: 'How far joints move, in px.' },
    { t: 'range', k: 'aScale', label: 'Wave size', min: 40, max: 2000, step: 10, dirty: LK, show: () => P.aMode === 'drift', title: 'Large waves move whole areas together; small waves make neighbouring joints move differently.' },
    { t: 'range', k: 'aJitter', label: 'Joint wobble', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'drift' },
    { t: 'range', k: 'aStiff', label: 'Line stiffness', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'step' || P.aMode === 'drift', title: 'Keeps lines close to their designed length, so the mesh bends at the joints instead of stretching.' },
    { t: 'range', k: 'aBreath', label: 'Breathing', min: 0, max: 0.25, step: 0.005, pct: true, dirty: LK, show: () => P.aMode === 'drift' },
    { t: 'range', k: 'aPulse', label: 'Circle pulse', min: 0, max: 0.5, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'drift' },
    { t: 'range', k: 'aReach', label: 'Pin falloff', min: 0, max: 2000, step: 10, dirty: LK, show: () => P.aMode === 'step' || P.aMode === 'drift', title: 'Distance over which movement fades in around pinned points.' },
    // highlight look
    { t: 'color', k: 'aHi', label: 'Highlight', dirty: LK, show: () => P.aMode === 'signal' || P.aMode === 'flow' },
    { t: 'range', k: 'aDim', label: 'Dim the rest', min: 0, max: 0.95, step: 0.01, pct: true, dirty: LK, show: () => P.aMode === 'signal' || P.aMode === 'flow', title: 'Fades unlit lines and joints toward the background so the highlight stands out.' },
    { t: 'range', k: 'aGlow', label: 'Line boost', min: 0, max: 3, step: 0.05, pct: true, dirty: LK, show: () => P.aMode === 'signal' || P.aMode === 'flow', title: 'Lit lines get this much wider.' },
    { t: 'range', k: 'aBump', label: 'Joint grow', min: 0, max: 2, step: 0.05, pct: true, dirty: LK, show: () => P.aMode === 'signal' || P.aMode === 'flow', title: 'Lit circles grow by this much.' },
    { t: 'range', k: 'aSeed', label: 'Seed', min: 1, max: 999, step: 1, dirty: LK },
    { t: 'note', html: 'Each object has its own motion: pick one in Objects. The mesh, sizes and look stay as designed while animating; switch back to <b>Design</b> to change them.' },
  ] },
  { id: 'spin', title: 'Rotation', kind: '3d', mode: 'animate', items: [
    { t: 'seg', k: 'aSpin', opts: [['off', 'Off'], ['spin', 'Spin'], ['swing', 'Swing']], dirty: LK, after: () => syncInspector(), title: 'Spin turns the shape all the way round. Swing rocks it back and forth. Either works with any motion above, or on its own with Motion set to None.' },
    { t: 'select', k: 'aSpinAxis', label: 'Around', opts: [['turn', 'Own axis'], ['v', 'Vertical'], ['h', 'Horizontal'], ['z', 'Front (roll)']], dirty: LK, show: () => P.aSpin !== 'off', title: 'Its own axis follows the shape’s Tilt, like a turntable. Vertical and horizontal are the canvas’s axes. Front rolls it in the canvas plane.' },
    { t: 'select', k: 'aSpinDir', label: 'Direction', opts: [['r', 'Right'], ['l', 'Left']], dirty: LK, show: () => P.aSpin !== 'off', title: 'Which way it turns (or which way a swing starts).' },
    { t: 'range', k: 'aSpinTurns', label: 'Turns per loop', min: 1, max: 6, step: 1, dirty: LK, show: () => P.aSpin === 'spin', title: 'Whole turns per loop, so it always loops seamlessly. Make the loop longer to turn slower.' },
    { t: 'check', k: 'aSpinEase', label: 'Ease each turn', dirty: LK, show: () => P.aSpin === 'spin', title: 'Off turns at a steady speed. On speeds up and slows down for each turn, with a brief rest in between.' },
    { t: 'range', k: 'aSwing', label: 'Swing angle', min: 2, max: 180, step: 1, unit: '°', dirty: LK, show: () => P.aSpin === 'swing', title: 'How far it rocks to each side.' },
    { t: 'range', k: 'aSpinTurns', label: 'Swings per loop', min: 1, max: 6, step: 1, dirty: LK, show: () => P.aSpin === 'swing' },
  ] },
  { id: 'animexport', title: 'Export animation', mode: 'animate', items: [
    { t: 'select', k: 'aFps', label: 'Frame rate', opts: [['24', '24 fps'], ['30', '30 fps'], ['60', '60 fps']], num: true },
    { t: 'range', k: 'exportScale', label: 'Scale', min: 1, max: 4, step: 1, unit: '×' },
    { t: 'range', k: 'aMbps', label: 'Bitrate (Mbps)', min: 1, max: 100, step: 1, title: 'Video quality in megabits per second, for MP4 and WebM. Higher is sharper and larger: about 10 for HD, 20–40 for 4K, 50+ for very fine lines.' },
    { t: 'buttons', items: [['Export MP4…', () => A.exportMP4(), 'primary'], ['Export WebM…', () => A.exportVideo()], ['PNG frames (.zip)…', () => A.exportFrames()], ['This frame (PNG)…', () => A.exportPNG()]] },
    { t: 'note', html: 'Exports one seamless loop. MP4 is encoded frame by frame, so its timing is exact. WebM records in real time, so it takes as long as the loop. Videos use the background colour; PNG frames keep a transparent background for After Effects.' },
  ] },
  { id: 'canvas', title: 'Canvas', items: [
    { t: 'size' },
    { t: 'color', k: 'bg', label: 'Background', dirty: PT },
    { t: 'check', k: 'transparent', label: 'Transparent background', dirty: PT },
    { t: 'check', k: 'cvOut', label: 'Work outside the canvas', dirty: PT },
    { t: 'check', k: 'cvShow', label: 'Show outside the canvas', dirty: PT, show: () => P.cvOut },
    { t: 'range', k: 'cvAlpha', label: 'Outside opacity', min: 0, max: 1, step: 0.01, pct: true, dirty: PT, show: () => P.cvOut && P.cvShow },
  ] },
  { id: 'shape3', title: '3D shape', kind: '3d', items: [
    { t: 'select', k: 'shape', label: 'Shape', opts: [...SHAPES3, ['custom', 'Imported model']], dirty: B, after: () => { if (P.shape === 'custom' && !S.obj.custom) { A.importOBJ(); return; } A.snapShape(); } },
    { t: 'buttons', items: [['Import OBJ…', () => A.importOBJ()], ['Fill surface', () => A.fillSurface()]] },
    { t: 'note', id: 'objNote', html: '' },
    { t: 'range', k: 'oRx', label: 'Tilt', min: -180, max: 180, step: 0.1, unit: '°', dirty: LK },
    { t: 'range', k: 'oRy', label: 'Turn', min: -180, max: 180, step: 0.1, unit: '°', dirty: LK },
    { t: 'range', k: 'oRz', label: 'Roll', min: -180, max: 180, step: 1, unit: '°', dirty: LK },
    { t: 'range', k: 'oPersp', label: 'Perspective', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, title: '0 is flat (orthographic), 100 is a wide-angle close-up.' },
    { t: 'range', k: 'oSize', label: 'Size', min: 40, max: 6000, step: 1, dirty: LK, title: 'Alt+scroll on the canvas also resizes.' },
    { t: 'range', k: 'oX', label: 'X', min: -2000, max: 8000, step: 1, dirty: LK },
    { t: 'range', k: 'oY', label: 'Y', min: -2000, max: 8000, step: 1, dirty: LK },
    { t: 'range', k: 'cullAlpha', label: 'Culled opacity', min: 0, max: 1, step: 0.01, pct: true, dirty: PT, title: 'Lines, circles and faces behind the model. 0 hides them, 100 shows them like the rest. They export as their own group.' },
    { t: 'check', k: 'm3Show', label: 'Show model while editing', dirty: PT, title: 'The model is only a painting guide. It never exports.' },
    { t: 'range', k: 'm3Alpha', label: 'Model opacity', min: 0.05, max: 1, step: 0.01, pct: true, dirty: PT, show: () => P.m3Show },
  ] },
  { id: 'text', title: 'Text', kind: 'text', items: [
    { t: 'textarea' },
    { t: 'textfont' },
    { t: 'range', k: 'tWeight', label: 'Weight', min: 100, max: 1000, step: 10, after: textRegen, title: 'Font weight. Inter and variable fonts take any value; other fonts use their nearest weight.' },
    { t: 'check', k: 'tItalic', label: 'Italic', after: textRegen },
    { t: 'range', k: 'tSize', label: 'Size', min: 8, max: 3000, step: 1, after: textRegen, title: 'Font size in px.' },
    { t: 'range', k: 'tLead', label: 'Line height', min: 0.5, max: 2.5, step: 0.01, unit: '×', after: textRegen, title: 'Distance between lines, as a multiple of the font size.' },
    { t: 'range', k: 'tTrack', label: 'Letter spacing', min: -0.2, max: 0.8, step: 0.005, pct: true, after: textRegen, title: 'Extra space between letters, as a share of the font size. Wider spacing keeps letters’ meshes apart.' },
    { t: 'seg', k: 'tAlign', opts: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], after: textRegen },
    { t: 'range', k: 'tX', label: 'X', min: -2000, max: 8000, step: 1, after: textMove, title: 'Centre of the text block. Drag the text with the Text tool (T) to move it.' },
    { t: 'range', k: 'tY', label: 'Y', min: -2000, max: 8000, step: 1, after: textMove },
    { t: 'tgroup' },
  ] },
  { id: 'textpts', title: 'Text points', kind: 'text', items: [
    { t: 'seg', k: 'tFill', opts: [['both', 'Outline + inside'], ['edge', 'Outline'], ['inside', 'Inside']], after: textRegen },
    { t: 'range', k: 'tEdge', label: 'Outline spacing', min: 2, max: 300, step: 1, after: textRegen, show: () => P.tFill !== 'inside', title: 'Distance between points along the letter outlines. Smaller keeps the letterforms crisper.' },
    { t: 'range', k: 'tSpacing', label: 'Inside spacing', min: 3, max: 300, step: 1, after: textRegen, show: () => P.tFill !== 'edge', title: 'Distance between points inside the letters.' },
    { t: 'range', k: 'tInset', label: 'Inset', min: 0, max: 120, step: 0.5, after: textRegen, title: 'Moves the outline points this far inside the letters, so circles and rounded faces stay within the letterforms.' },
    { t: 'range', k: 'tVar', label: 'Variation', min: 0, max: 1, step: 0.01, pct: true, after: textRegen, title: 'Uneven spacing between points.' },
    { t: 'range', k: 'tSeed', label: 'Seed', min: 1, max: 999, step: 1, after: textRegen, title: 'A different random spread of the same points.' },
    { t: 'check', k: 'tClip', label: 'Cut lines between letters', dirty: B, title: 'Drops mesh lines that leave the letters, so neighbouring letters and counters (the holes in o, a, e…) stay open.' },
    { t: 'buttons', items: [['Text tool', () => A.setTool('text')], ['Convert to mesh', () => A.convertText()]] },
    { t: 'note', html: 'The mesh follows the text as you type. You can still paint, erase and push points here: painted points stay when the text changes, but moved or erased letter points come back. <b>Convert to mesh</b> turns it into a normal 2D mesh to art-direct freely.' },
  ] },
  { id: 'image', title: 'Image', kind: 'img', items: [
    { t: 'buttons', items: [['Import image…', () => A.importImage()], ['Spread points again', () => A.regenImage(false), 'primary']] },
    { t: 'note', id: 'imgNote', html: '' },
    { t: 'seg', k: 'iMode', opts: [['bright', 'Brightest areas'], ['dark', 'Darkest areas']], dirty: PT, after: regen },
    { t: 'range', k: 'iThresh', label: 'Threshold', min: 0, max: 1, step: 0.01, pct: true, dirty: PT, after: regen, title: 'Brightness where the mask starts. In Brightest areas, everything brighter than this gets points; in Darkest areas, everything darker.' },
    { t: 'range', k: 'iSoft', label: 'Smoothing', min: 0, max: 12, step: 1, dirty: PT, after: regen, title: 'Blurs the picture before the mask is made, so the mask has smoother edges and fewer specks.' },
    { t: 'select', k: 'iMaskShow', label: 'Mask preview', opts: [['tint', 'Tint'], ['bw', 'Black and white'], ['off', 'Off']], dirty: PT, title: 'Shows the mask over the picture while you edit. Never exported.' },
    { t: 'range', k: 'iSpacing', label: 'Spacing', min: 4, max: 200, step: 1, dirty: PT, after: regen, title: 'Distance between points, in px.' },
    { t: 'range', k: 'iVar', label: 'Density by tone', min: 0, max: 1, step: 0.01, pct: true, dirty: PT, after: regen, title: 'Packs points closer where the picture is brightest (or darkest) and spreads them out near the threshold. 0 spaces them evenly.' },
    { t: 'check', k: 'iEdge', label: 'Trace outlines first', dirty: PT, after: regen, title: 'Places points along the edge of the mask before filling the inside, so shapes keep a crisp silhouette.' },
    { t: 'range', k: 'iSeed', label: 'Seed', min: 1, max: 999, step: 1, dirty: PT, after: regen, title: 'Another random spread with the same settings.' },
    { t: 'check', k: 'iAuto', label: 'Update points automatically', title: 'Spread the points again whenever a mask or spacing setting changes. This replaces your point edits (Ctrl+Z brings them back). Turn it off to keep hand-edited points while you try settings.' },
    { t: 'note', html: 'The points are yours to edit: <b>Select</b> (V) to drag them, <b>Add</b> (A), <b>Paint</b> (B), <b>Erase</b> (E) and <b>Push</b> (P) all work here.' },
    { t: 'check', k: 'iShow', label: 'Show image while editing', dirty: PT },
    { t: 'check', k: 'iExport', label: 'Include image in export', dirty: PT, title: 'Puts the picture under the mesh in PNG and SVG exports, for posters that combine the photo and the mesh.' },
    { t: 'range', k: 'iAlpha', label: 'Image opacity', min: 0.02, max: 1, step: 0.01, pct: true, dirty: PT, show: () => P.iShow || P.iExport },
    { t: 'range', k: 'iSize', label: 'Width', min: 20, max: 16000, step: 1, dirty: PT, after: regen, title: 'Width of the picture on the canvas, in px.' },
    { t: 'range', k: 'iX', label: 'X', min: -4000, max: 16000, step: 1, dirty: PT, after: regen, title: 'Centre of the picture.' },
    { t: 'range', k: 'iY', label: 'Y', min: -4000, max: 16000, step: 1, dirty: PT, after: regen, title: 'Centre of the picture.' },
    { t: 'buttons', items: [['Fit to canvas', () => A.fitImage()]] },
  ] },
  { id: 'svglayer', title: 'SVG layer', kind: 'svg', items: [
    { t: 'buttons', items: [['Import SVG…', () => A.importSvg(), 'primary'], ['Fit to canvas', () => A.fitSvg()]] },
    { t: 'note', id: 'svgNote', html: '' },
    { t: 'range', k: 'vAlpha', label: 'Opacity', min: 0, max: 1, step: 0.01, pct: true, dirty: PT },
    { t: 'range', k: 'vW', label: 'Width', min: 1, max: 16000, step: 1, dirty: PT, title: 'Width of the SVG on the canvas, in px. The height follows.' },
    { t: 'range', k: 'vX', label: 'X', min: -4000, max: 16000, step: 1, dirty: PT, title: 'Centre of the SVG.' },
    { t: 'range', k: 'vY', label: 'Y', min: -4000, max: 16000, step: 1, dirty: PT, title: 'Centre of the SVG.' },
    { t: 'note', html: 'An SVG layer shows the file as it is: nothing on it can be painted or selected. It is part of PNG, SVG and video exports and is saved inside the project. Move it up or down in Objects to put it in front of or behind meshes.' },
  ] },
  { id: 'groups', title: 'Colours', items: [{ t: 'groups' }] },
  { id: 'brush', title: 'Brushes', items: [
    { t: 'seg', k: 'bMode', opts: [['scatter', 'Scatter'], ['line', 'Line']], after: () => A.refreshHint() },
    { t: 'range', k: 'bSize', label: 'Size', min: 10, max: 800, step: 1, title: 'Brush diameter. [ and ] change it while painting.', after: () => A.refreshHint() },
    { t: 'range', k: 'bSpacing', label: 'Spacing', min: 4, max: 200, step: 1, title: 'Minimum distance between points.', after: () => A.refreshHint() },
    { t: 'range', k: 'bVar', label: 'Variation', min: 0, max: 1, step: 0.01, pct: true, title: 'Uneven spacing in Scatter, sideways wobble in Line.' },
    { t: 'check', k: 'bPressure', label: 'Pen pressure sets brush size' },
    { t: 'range', k: 'eraseSize', label: 'Eraser size', min: 10, max: 600, step: 1 },
    { t: 'range', k: 'eraseStrength', label: 'Eraser strength', min: 0, max: 1, step: 0.01, pct: true, title: 'Share of the points under the eraser that a stroke removes. 100 clears the area, lower values thin it out.' },
    { t: 'range', k: 'pushSize', label: 'Push size', min: 20, max: 800, step: 1 },
    { t: 'range', k: 'pushStrength', label: 'Push strength', min: 0.05, max: 1, step: 0.01, pct: true },
    { t: 'buttons', items: [['Try an example', () => A.example()], ['Clear all points', () => A.clearPoints()]] },
  ] },
  { id: 'looks', title: 'Looks', items: [{ t: 'presets' }] },
  { id: 'mesh', title: 'Mesh', items: [
    { t: 'range', k: 'reach', label: 'Reach', min: 1, max: 4, step: 0.05, dirty: B, title: 'How far a point connects, as a multiple of the gap to its nearest neighbour.' },
    { t: 'range', k: 'sliver', label: 'Sliver cut', min: 0, max: 40, step: 1, unit: '°', dirty: B, title: 'Drops thin triangles whose smallest angle is below this.' },
    { t: 'range', k: 'quadAmt', label: 'Quads', min: 0, max: 1, step: 0.01, pct: true, dirty: B, title: 'Share of triangle pairs merged into quads.' },
    { t: 'range', k: 'pentAmt', label: 'Pentagons', min: 0, max: 1, step: 0.01, pct: true, dirty: B, title: 'Share of leftover triangles merged into pentagons.' },
    { t: 'range', k: 'mergeChaos', label: 'Merge chaos', min: 0, max: 1, step: 0.01, pct: true, dirty: B },
    { t: 'range', k: 'relax', label: 'Relax', min: 0, max: 1, step: 0.01, pct: true, dirty: B, title: 'Evens out the mesh by moving each joint toward the middle of its neighbours. On 3D shapes the joints slide along the surface.' },
    { t: 'check', k: 'crossGroups', label: 'Connect different colours', dirty: B },
    { t: 'check', k: 'loose', label: 'Keep single edges between faces', dirty: B, title: 'Short connections that are not part of a face.' },
    { t: 'check', k: 'bridges', label: 'Bridge separate clusters', dirty: B },
    { t: 'range', k: 'bridgeReach', label: 'Bridge reach', min: 1, max: 40, step: 0.5, unit: '×', dirty: B, show: () => P.bridges, title: 'Longest bridge, as a multiple of the typical point spacing.' },
    { t: 'range', k: 'seed', label: 'Seed', min: 1, max: 999, step: 1, dirty: B },
  ] },
  { id: 'circles', title: 'Circles', items: [
    { t: 'check', k: 'cOn', label: 'Circles on points', dirty: LK },
    { t: 'select', k: 'cPlace', label: 'Placement', opts: [['all', 'Every point'], ['painted', 'Painted with the ball brush']], dirty: LK, show: () => P.cOn, title: 'Every point gets a circle, or only the points you paint with the ball brush (C). With Grow until touching, painted balls grow until they touch each other.' },
    { t: 'buttons', items: [['Ball brush', () => A.setTool('ball')], ['Clear painted', () => { if (!S.points.some((p) => p.b)) return; snapshot(); S.points.forEach((p) => (p.b = 0)); inval(LOOK); touch(); }]], show: () => P.cOn && P.cPlace === 'painted' },
    { t: 'select', k: 'cSizeMode', label: 'Size', opts: [['pack', 'Grow until touching'], ['fit', 'Fit to spacing'], ['fixed', 'Fixed'], ['degree', 'By number of links'], ['tone', 'By image tone']], dirty: LK, show: () => P.cOn },
    { t: 'range', k: 'cGap', label: 'Gap', min: 0, max: 60, step: 0.5, dirty: LK, show: () => P.cOn && P.cSizeMode === 'pack', title: 'Minimum space left between touching circles.' },
    { t: 'range', k: 'cGrowVar', label: 'Growth variation', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.cOn && P.cSizeMode === 'pack', title: 'Circles grow at different speeds, so sizes vary more. 0 grows them all equally.' },
    { t: 'range', k: 'cMaxR', label: 'Max radius', min: 0, max: 400, step: 1, dirty: LK, show: () => P.cOn && P.cSizeMode === 'pack', title: '0 means no limit.' },
    { t: 'range', k: 'cFit', label: 'Fill', min: 0.05, max: 2, step: 0.01, pct: true, dirty: LK, show: () => P.cOn && P.cSizeMode === 'fit', title: '100 makes neighbouring circles touch.' },
    { t: 'range', k: 'cSize', label: 'Radius', min: 0.5, max: 120, step: 0.5, dirty: LK, show: () => P.cOn && P.cSizeMode !== 'fit' },
    { t: 'range', k: 'cVar', label: 'Size variation', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.cOn && P.cSizeMode !== 'pack' },
    { t: 'select', k: 'cColorMode', label: 'Colour', opts: COLOR_MODES, dirty: LK, show: () => P.cOn },
    { t: 'color', k: 'cColor', label: 'Fill', dirty: LK, show: () => P.cOn && P.cColorMode === 'solid' },
    { t: 'range', k: 'cAlpha', label: 'Opacity', min: 0, max: 1, step: 0.01, pct: true, dirty: PT, show: () => P.cOn },
    { t: 'select', k: 'cBlend', label: 'Blend', opts: [['source-over', 'Normal'], ['screen', 'Screen'], ['multiply', 'Multiply'], ['lighter', 'Add'], ['overlay', 'Overlay']], dirty: PT, show: () => P.cOn },
    { t: 'range', k: 'cRing', label: 'Outline', min: 0, max: 8, step: 0.25, dirty: PT, show: () => P.cOn, title: 'Ring around each circle in the line colour.' },
    { t: 'seg', k: 'cOrder', opts: [['below', 'Below lines'], ['above', 'Above lines']], dirty: PT, show: () => P.cOn },
  ] },
  { id: 'lines', title: 'Lines', items: [
    { t: 'check', k: 'lOn', label: 'Mesh lines', dirty: LK },
    { t: 'select', k: 'lColorMode', label: 'Colour', opts: COLOR_MODES.map(([v, l]) => [v, v === 'group' ? 'Blend of colour groups' : l]), dirty: LK, show: () => P.lOn },
    { t: 'color', k: 'lColor', label: 'Line colour', dirty: LK, show: () => P.lOn && (P.lColorMode === 'solid' || styled()) },
    { t: 'range', k: 'lWidth', label: 'Width', min: 0, max: 12, step: 0.05, dirty: PT, show: () => P.lOn },
    { t: 'range', k: 'lAlpha', label: 'Opacity', min: 0, max: 1, step: 0.01, pct: true, dirty: PT, show: () => P.lOn },
    { t: 'check', k: 'lBridgeDash', label: 'Dashed bridges', dirty: LK, show: () => P.lOn && P.bridges },
  ] },
  { id: 'faces', title: 'Faces', items: [
    { t: 'select', k: 'fFill', label: 'Fill', opts: [['none', 'None'], ...COLOR_MODES], dirty: LK },
    { t: 'color', k: 'fColor', label: 'Colour', dirty: LK, show: () => P.fFill === 'solid' },
    { t: 'range', k: 'fAlpha', label: 'Opacity', min: 0, max: 1, step: 0.01, pct: true, dirty: PT, show: () => P.fFill !== 'none' },
    { t: 'range', k: 'round', label: 'Rounding', min: 0, max: 1, step: 0.01, pct: true, dirty: LK },
    { t: 'range', k: 'roundMax', label: 'Max corner', min: 1, max: 300, step: 1, dirty: LK, show: () => P.round > 0 },
    { t: 'range', k: 'inset', label: 'Gap', min: 0, max: 60, step: 0.5, dirty: LK },
    { t: 'note', html: 'With rounding or a gap, lines follow each face’s outline.', show: () => styled() && P.lOn },
  ] },
  { id: 'markers', title: 'Markers', items: [
    { t: 'check', k: 'mkOn', label: 'Markers on vertices', dirty: LK },
    { t: 'select', k: 'mkPlace', label: 'Placement', opts: [['painted', 'Painted'], ['random', 'Random'], ['both', 'Painted + random']], dirty: LK, show: () => P.mkOn },
    { t: 'range', k: 'mkDensity', label: 'Density', min: 0, max: 1, step: 0.005, pct: true, dirty: LK, show: () => P.mkOn && P.mkPlace !== 'painted', title: 'Share of vertices that get a marker. Seed (in Mesh) changes which ones.' },
    { t: 'buttons', items: [['Marker brush', () => A.setTool('mark')], ['Clear painted', () => { if (!S.points.some((p) => p.m)) return; snapshot(); S.points.forEach((p) => (p.m = 0)); inval(LOOK); touch(); }]], show: () => P.mkOn && P.mkPlace !== 'random' },
    { t: 'select', k: 'mkShape', label: 'Shape', opts: [['square', 'Square'], ['rounded', 'Rounded square'], ['circle', 'Circle'], ['diamond', 'Diamond'], ['hexagon', 'Hexagon'], ['triangle', 'Triangle'], ['custom', 'Custom SVG…']], dirty: LK, show: () => P.mkOn, after: () => { if (P.mkShape === 'custom' && !S.markShape) pickMarkShape(); } },
    { t: 'markshape', show: () => P.mkOn && P.mkShape === 'custom' },
    { t: 'range', k: 'mkSize', label: 'Size', min: 4, max: 200, step: 1, dirty: PT, show: () => P.mkOn },
    { t: 'range', k: 'mkRot', label: 'Tilt', min: 0, max: 45, step: 1, unit: '°', dirty: LK, show: () => P.mkOn, title: 'Random rotation up to this angle.' },
    { t: 'check', k: 'mkFill', label: 'Fill', dirty: PT, show: () => P.mkOn },
    { t: 'color', k: 'mkFillColor', label: 'Fill colour', dirty: PT, show: () => P.mkOn && P.mkFill },
    { t: 'range', k: 'mkStroke', label: 'Outline', min: 0, max: 8, step: 0.25, dirty: PT, show: () => P.mkOn },
    { t: 'color', k: 'mkStrokeColor', label: 'Outline colour', dirty: PT, show: () => P.mkOn && P.mkStroke > 0 },
    { t: 'check', k: 'mkNum', label: 'Vertex numbers', dirty: PT, show: () => P.mkOn },
    { t: 'color', k: 'mkNumColor', label: 'Number colour', dirty: PT, show: () => P.mkOn && P.mkNum },
    { t: 'range', k: 'mkNumSize', label: 'Number size', min: 0.1, max: 1.5, step: 0.01, pct: true, dirty: PT, show: () => P.mkOn && P.mkNum },
    { t: 'range', k: 'mkWeight', label: 'Weight', min: 100, max: 1000, step: 10, dirty: PT, show: () => P.mkOn && P.mkNum },
    { t: 'check', k: 'mkRotateNum', label: 'Numbers tilt with the shape', dirty: PT, show: () => P.mkOn && P.mkNum },
    { t: 'font', show: () => P.mkOn && P.mkNum },
  ] },
  { id: 'gradient', title: 'Gradient', items: [
    { t: 'note', html: 'Set a <b>Colour</b> above to <b>Gradient</b> to use this.', show: () => !usesGrad() },
    { t: 'select', k: 'gradSrc', label: 'Runs along', opts: [['x', 'Left → right'], ['y', 'Top → bottom'], ['radial', 'Centre → edge'], ['random', 'Random'], ['degree', 'Number of links'], ['spacing', 'Dense → sparse']], dirty: LK, show: usesGrad },
    { t: 'gradient', show: usesGrad },
    { t: 'range', k: 'steps', label: 'Steps', min: 0, max: 16, step: 1, dirty: LK, show: usesGrad, title: '0 is smooth, 2 or more posterises into bands.' },
  ] },
  { id: 'view', title: 'View', closed: true, items: [
    { t: 'check', k: 'showHandles', label: 'Always show points', dirty: PT },
  ] },
  { id: 'export', title: 'Export', items: [
    { t: 'range', k: 'exportScale', label: 'PNG scale', min: 1, max: 6, step: 1, unit: '×' },
    { t: 'buttons', items: [['Export SVG…', () => A.exportSVG(), 'primary'], ['Export PNG…', () => A.exportPNG()], ['Copy SVG', () => A.copySVG()]] },
    { t: 'note', html: 'SVG keeps each object as a group with background, faces, lines and circles as separate layers. Parts hidden behind a 3D shape go in their own “culled” group.' },
  ] },
];

const binds: (() => void)[] = [];
let openState: Record<string, boolean> = {};
try { openState = JSON.parse(localStorage.getItem('cm-open2') || '{}'); } catch { /* ignore */ }
const fmt = (it: Item, v: number) => (it.pct ? String(Math.round(v * 100)) : it.step < 1 ? (+v).toFixed(it.step < 0.1 ? 2 : 1) : String(v));

function rangeCtl(it: Item, id: string, onChange: () => void) {
  const r = h('input', { type: 'range', id, min: it.min, max: it.max, step: it.step, 'aria-label': it.label }) as HTMLInputElement;
  const n = h('input', { class: 'inp num', type: 'number', 'aria-label': it.label + ' value', min: it.pct ? it.min * 100 : it.min, max: it.pct ? it.max * 100 : it.max, step: it.pct ? 1 : it.step }) as HTMLInputElement;
  const paintFill = () => r.style.setProperty('--fill', ((+r.value - it.min) / (it.max - it.min)) * 100 + '%');
  const set = (v: number) => { v = clamp(+v, it.min, it.max); v = it.step >= 1 ? Math.round(v) : Math.round(v / it.step) * it.step; P[it.k] = v; r.value = String(v); n.value = fmt(it, v); paintFill(); };
  r.oninput = () => { set(+r.value); onChange(); };
  n.onchange = () => { set(it.pct ? +n.value / 100 : +n.value); onChange(); };
  n.onkeydown = (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const st = (it.pct ? 0.01 : it.step) * (e.shiftKey ? 10 : 1); set(P[it.k] + (e.key === 'ArrowUp' ? st : -st)); onChange(); } };
  binds.push(() => { r.value = String(P[it.k]); n.value = fmt(it, P[it.k]); paintFill(); });
  const lbl = h('label', { class: 'lbl scrub', for: id }, it.label);
  lbl.onpointerdown = (e) => {
    e.preventDefault(); lbl.setPointerCapture(e.pointerId);
    const x0 = e.clientX, v0 = P[it.k], span = it.max - it.min;
    lbl.onpointermove = (ev) => { set(v0 + ((ev.clientX - x0) / 300) * span * (ev.shiftKey ? 0.2 : 1)); onChange(); };
    lbl.onpointerup = () => { lbl.onpointermove = lbl.onpointerup = null; };
  };
  return h('div', { class: 'row' }, lbl, h('div', { class: 'slider' }, r, n));
}

function colorCtl(it: Item, id: string, onChange: () => void) {
  const c = colorInput(it.label, '#000000', { id });
  const hx = h('input', { class: 'hex', 'aria-label': it.label + ' hex', spellcheck: 'false' }) as HTMLInputElement;
  c.oninput = () => { P[it.k] = c.value; hx.value = c.value.slice(1); onChange(); };
  hx.onchange = () => { const v = '#' + hx.value.replace('#', ''); if (/^#[0-9a-f]{6}$/i.test(v)) { P[it.k] = v.toLowerCase(); c.value = P[it.k]; onChange(); } else hx.value = P[it.k].slice(1); };
  binds.push(() => { c.value = P[it.k]; hx.value = P[it.k].slice(1); });
  return h('div', { class: 'row' }, h('label', { class: 'lbl', for: id }, it.label), h('div', { class: 'swatch-inp' }, c, hx));
}

/* ---------- marker font and custom shape ---------- */
async function pickMarkShape() {
  const f = await pickFile([{ name: 'SVG shape', extensions: ['svg'] }], 'text');
  if (!f) { if (!S.markShape) { P.mkShape = 'square'; syncInspector(); } return; }
  const s = parseSvg(f.text!, f.name);
  if (!s) { toast('No filled shapes found in that SVG. Convert strokes and text to outlines first.', true); return; }
  S.markShape = s; P.mkShape = 'custom'; syncInspector(); inval(LOOK); touch();
}
/** Push: an SVG icon drawn inside each ball, filled with one colour. */
async function pickBallIcon() {
  const f = await pickFile([{ name: 'SVG icon', extensions: ['svg'] }], 'text');
  if (!f) return;
  if (!parseSvg(f.text!, f.name)) { toast('No filled shapes found in that SVG. Convert strokes and text to outlines first.', true); return; }
  P.aBallSvg = f.text!; P.aBallSvgName = f.name; syncInspector(); inval(LOOK); touch();
}
function ballIconCtl() {
  const note = h('p', { class: 'hint' }), rm = h('button', { class: 'btn', type: 'button', onclick: () => { P.aBallSvg = ''; P.aBallSvgName = ''; syncInspector(); inval(LOOK); touch(); } }, 'Remove icon');
  binds.push(() => { note.innerHTML = P.aBallSvg ? `Icon: <b>${P.aBallSvgName || 'SVG'}</b>. It takes one colour, set below.` : 'Put an icon inside each ball: choose an SVG with filled shapes.'; rm.style.display = P.aBallSvg ? '' : 'none'; });
  return h('div', { class: 'groups-wrap' }, h('div', { class: 'btns' }, h('button', { class: 'btn', type: 'button', onclick: pickBallIcon }, 'Ball icon SVG…'), rm), note);
}
function markShapeCtl() {
  const note = h('p', { class: 'hint' });
  binds.push(() => { note.innerHTML = S.markShape ? `Using <b>${S.markShape.name}</b>.` : 'Choose an SVG with a filled shape.'; });
  return h('div', { class: 'groups-wrap' }, h('div', { class: 'btns' }, h('button', { class: 'btn', type: 'button', onclick: pickMarkShape }, 'Choose SVG…')), note);
}
function fontCtl() {
  const name = h('span', { class: 'font-name' });
  const remove = h('button', { class: 'btn', type: 'button', onclick: async () => { await forgetFont(); syncInspector(); inval(PAINT); } }, 'Remove');
  const load = h('button', { class: 'btn', type: 'button', onclick: async () => {
    try {
      const f = await pickFile([{ name: 'Font', extensions: ['ttf', 'otf', 'woff', 'woff2'] }], 'dataurl');
      if (!f) return;
      const buf = await (await fetch(f.dataUrl!)).arrayBuffer();
      await useFontFile(buf, f.name);
      syncInspector(); inval(PAINT); toast(`Numbers now use ${labelFont.name}`);
    } catch { toast('That file could not be loaded as a font.', true); }
  } }, 'Load font…');
  binds.push(() => { name.textContent = labelFont.loaded ? labelFont.name : 'Inter (built in)'; remove.hidden = !labelFont.loaded; });
  return h('div', { class: 'groups-wrap' },
    h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Font'), name),
    h('div', { class: 'btns' }, load, remove),
    h('p', { class: 'hint' }, 'The font is remembered in this browser and saved inside your project files. SVG exports name the font, so install it to see it in Illustrator or Figma.'));
}

/* ---------- text objects ---------- */
let lastTextSnap = 0, lastTextObj: any = null;
/** One undo step per burst of text edits. */
function textSnap() { const now = Date.now(); if (now - lastTextSnap > 900 || lastTextObj !== S.obj) snapshot(); lastTextSnap = now; lastTextObj = S.obj; }
function textRegen() { if (S.obj.kind !== 'text') return; textSnap(); touch(); void regenText(S.obj, () => emit()); }
function textMove() { if (S.obj.kind !== 'text') return; textSnap(); touch(); moveLoaded(); }
A.textRegen = textRegen;
function textareaCtl() {
  const ta = h('textarea', { class: 'inp text-inp', rows: 2, spellcheck: 'false', 'aria-label': 'Text', placeholder: 'Type here' }) as HTMLTextAreaElement;
  ta.oninput = () => { P.txt = ta.value; textRegen(); };
  binds.push(() => { if (document.activeElement !== ta) ta.value = P.txt; });
  return h('div', { class: 'groups-wrap' }, ta);
}
function textFontCtl() {
  const sl = h('select', { class: 'inp', id: 'c-text-font' }) as HTMLSelectElement;
  const fill = () => { sl.innerHTML = ''; for (const [v, l] of TEXT_FONTS) sl.append(h('option', { value: v }, l)); if (!TEXT_FONTS.some((f) => f[0] === P.tFont)) sl.append(h('option', { value: P.tFont }, fontLabel(P.tFont) + ' (not loaded)')); sl.append(h('option', { value: '__load' }, 'Load font file…')); sl.value = P.tFont; };
  sl.onchange = async () => {
    if (sl.value !== '__load') { P.tFont = sl.value; textRegen(); return; }
    sl.value = P.tFont;
    try {
      const f = await pickFile([{ name: 'Font', extensions: ['ttf', 'otf', 'woff', 'woff2'] }], 'dataurl');
      if (!f) return;
      const buf = await (await fetch(f.dataUrl!)).arrayBuffer();
      P.tFont = await loadTextFont(buf, f.name); fill(); textRegen(); toast(`Text now uses ${fontLabel(P.tFont)}`);
    } catch { toast('That file could not be loaded as a font.', true); }
  };
  binds.push(fill);
  return h('div', { class: 'row', 'data-tip': 'Typeface of the text. Load your own font file: it stays in this browser and is never uploaded.' }, h('label', { class: 'lbl', for: 'c-text-font' }, 'Font'), sl);
}
function textGroupCtl() {
  const sl = h('select', { class: 'inp', id: 'c-text-group' }) as HTMLSelectElement;
  sl.onchange = () => {
    const g = +sl.value; if (g === P.tGroup) return;
    snapshot(); P.tGroup = g; if (S.obj.tDone) S.obj.tDone.tGroup = g; for (const p of S.points) if (p.t) p.g = g; inval(BUILD); touch(); emit();
  };
  binds.push(() => { sl.innerHTML = ''; for (const g of S.groups) sl.append(h('option', { value: g.id }, g.name)); sl.value = String(S.groups.some((g) => g.id === P.tGroup) ? P.tGroup : S.groups[0]?.id); });
  return h('div', { class: 'row', 'data-tip': 'Colour group of the letter points. Add colours in Colours below.' }, h('label', { class: 'lbl', for: 'c-text-group' }, 'Colour'), sl);
}

/* ---------- colour groups ---------- */
function groupsCtl() {
  const list = h('div', { class: 'groups', role: 'listbox', 'aria-label': 'Colour groups' });
  const moveBtn = h('button', { class: 'btn', type: 'button', onclick: () => {
    if (!S.sel.size) return; snapshot();
    for (const p of S.points) if (S.sel.has(p.id)) p.g = S.activeGroup;
    inval(BUILD); emit(); toast('Moved selected points to this colour');
  } }, 'Move selection here');
  const render = () => {
    const counts = new Map<number, number>(); for (const p of S.points) counts.set(p.g, (counts.get(p.g) || 0) + 1);
    list.innerHTML = '';
    for (const g of S.groups) {
      const sw = colorInput(`${g.name} colour`, g.color);
      sw.oninput = () => { g.color = sw.value; inval(LOOK); touch(); };
      sw.onclick = (e) => e.stopPropagation();
      const name = h('input', { class: 'gname', value: g.name, 'aria-label': 'Colour name', spellcheck: 'false' }) as HTMLInputElement;
      name.onchange = () => { g.name = name.value.trim() || g.name; touch(); };
      name.onclick = (e) => e.stopPropagation();
      const eye = h('button', { class: 'icon-btn sm', type: 'button', title: g.visible ? 'Hide' : 'Show', 'aria-label': (g.visible ? 'Hide ' : 'Show ') + g.name, 'aria-pressed': String(!g.visible), html: g.visible ? '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.6A10 10 0 0112 5.5c6.5 0 10 6.5 10 6.5a17 17 0 01-3.2 3.9M6.6 6.6C3.7 8.4 2 12 2 12s3.5 6.5 10 6.5a9.6 9.6 0 004.4-1"/></svg>', onclick: (e: MouseEvent) => { e.stopPropagation(); g.visible = !g.visible; inval(BUILD); render(); } });
      const del = h('button', { class: 'icon-btn sm', type: 'button', title: 'Delete colour and its points', 'aria-label': `Delete ${g.name} and its points`, html: icon('trash'), disabled: S.groups.length <= 1, onclick: (e: MouseEvent) => {
        e.stopPropagation(); if (S.groups.length <= 1) return; snapshot();
        S.points = S.points.filter((p) => p.g !== g.id); S.groups = S.groups.filter((x) => x.id !== g.id);
        if (S.activeGroup === g.id) S.activeGroup = S.groups[0].id;
        inval(BUILD); emit();
      } });
      const row = h('div', { class: 'grow-row' + (g.id === S.activeGroup ? ' active' : ''), role: 'option', 'aria-selected': String(g.id === S.activeGroup), tabindex: 0, title: 'Paint with this colour', onclick: () => { S.activeGroup = g.id; render(); A.refreshHint(); }, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); S.activeGroup = g.id; render(); A.refreshHint(); } } },
        h('span', { class: 'sw' }, sw), name, h('span', { class: 'cnt' }, String(counts.get(g.id) || 0)), eye, del);
      list.append(row);
    }
    moveBtn.hidden = !S.sel.size;
  };
  binds.push(render);
  const add = h('button', { class: 'btn', type: 'button', html: `${icon('plus')}<span>Add colour</span>`, onclick: () => { addGroup(); touch(); render(); A.refreshHint(); } });
  return h('div', { class: 'groups-wrap' }, list, h('div', { class: 'btns' }, add, moveBtn), h('p', { class: 'hint' }, 'The highlighted colour is the one you paint with. Hiding a colour removes its points from the mesh.'));
}

/* ---------- objects (layers) ---------- */
const OBJ_ICON: Record<string, string> = {
  '2d': '<svg viewBox="0 0 24 24"><path d="M4 6l6-2 6 3 4-1-1 7 1 6-6 1-5-2-5 1 1-7z"/><path d="M10 4l1 8-7-1M11 12l5-5M11 12l3 7M11 12l-5 7"/></svg>',
  '3d': '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/></svg>',
  text: '<svg viewBox="0 0 24 24"><path d="M5 6.5V4.5h14v2M12 4.5v15M9 19.5h6"/></svg>',
  img: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/></svg>',
  svg: '<svg viewBox="0 0 24 24"><path d="M5 19L12 5l7 14"/><path d="M8 13h8"/><circle cx="12" cy="5" r="1.6"/><circle cx="5" cy="19" r="1.6"/><circle cx="19" cy="19" r="1.6"/></svg>',
};
const OBJ_KIND_NAME: Record<string, string> = { '2d': '2D mesh', '3d': '3D shape', text: 'Text', img: 'Image mesh', svg: 'SVG layer' };
function objectsCtl() {
  const list = h('div', { class: 'objs', role: 'listbox', 'aria-label': 'Objects' });
  const pick = (o: Obj) => { if (o.id === S.activeId) return; setActive(o.id); A.objectChanged(); };
  let dragId = 0;
  const render = () => {
    syncObj();
    list.innerHTML = '';
    // top of the list is in front, like Figma's layers
    for (const o of [...S.objects].reverse()) {
      const name = h('input', { class: 'gname', value: o.name, 'aria-label': 'Object name', spellcheck: 'false' }) as HTMLInputElement;
      name.onchange = () => { o.name = name.value.trim() || o.name; touch(); };
      name.onclick = (e) => { e.stopPropagation(); pick(o); };
      const eye = h('button', { class: 'icon-btn sm', type: 'button', title: o.visible ? 'Hide' : 'Show', 'aria-label': (o.visible ? 'Hide ' : 'Show ') + o.name, 'aria-pressed': String(!o.visible), html: o.visible ? '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.6A10 10 0 0112 5.5c6.5 0 10 6.5 10 6.5a17 17 0 01-3.2 3.9M6.6 6.6C3.7 8.4 2 12 2 12s3.5 6.5 10 6.5a9.6 9.6 0 004.4-1"/></svg>', onclick: (e: MouseEvent) => { e.stopPropagation(); o.visible = !o.visible; touch(); invalAll(PAINT); render(); } });
      const more: HTMLButtonElement = h('button', { class: 'icon-btn sm', type: 'button', title: 'More', 'aria-label': `More for ${o.name}`, 'aria-haspopup': 'menu', html: '<svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="18" cy="12" r="1.4" fill="currentColor"/></svg>', onclick: (e: MouseEvent) => {
        e.stopPropagation();
        const i = S.objects.indexOf(o);
        popupMenu(more, [
          { label: 'Duplicate', run: () => duplicate(o) },
          ...(o.kind === 'text' ? [{ label: 'Convert to mesh', run: () => { if (o.id !== S.activeId) { setActive(o.id); A.objectChanged(); } A.convertText(); } }] : []),
          { label: 'Bring forward', disabled: i >= S.objects.length - 1, run: () => moveObj(o, i + 1) },
          { label: 'Send backward', disabled: i <= 0, run: () => moveObj(o, i - 1) },
          'sep',
          { label: 'Delete', disabled: S.objects.length <= 1, run: () => removeObj(o) },
        ]);
      } }) as HTMLButtonElement;
      const n = o.id === S.activeId ? S.points.length : o.points.length;
      const row = h('div', { class: 'grow-row obj-row' + (o.id === S.activeId ? ' active' : ''), role: 'option', 'aria-selected': String(o.id === S.activeId), tabindex: 0, draggable: 'true', title: 'Drag to reorder',
        onclick: () => pick(o), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(o); } } },
        h('span', { class: 'kind', html: OBJ_ICON[o.kind], title: OBJ_KIND_NAME[o.kind] }), name, h('span', { class: 'cnt' }, String(n)), eye, more);
      row.ondragstart = (e) => { dragId = o.id; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', String(o.id)); };
      row.ondragover = (e) => { if (!dragId) return; e.preventDefault(); row.classList.add('drop'); };
      row.ondragleave = () => row.classList.remove('drop');
      row.ondrop = (e) => { e.preventDefault(); row.classList.remove('drop'); const d = S.objects.find((x) => x.id === dragId); dragId = 0; if (d && d !== o) moveObj(d, S.objects.indexOf(o)); };
      row.ondragend = () => { dragId = 0; };
      list.append(row);
    }
  };
  binds.push(render);
  const add2 = h('button', { class: 'btn', type: 'button', html: `${icon('plus')}<span>2D mesh</span>`, onclick: () => { snapshot(); addObject(makeObject('2d')); touch(); A.objectChanged(); } });
  const add3: HTMLButtonElement = h('button', { class: 'btn', type: 'button', 'aria-haspopup': 'menu', html: `${icon('plus')}<span>3D shape</span>`, onclick: () => popupMenu(add3, [
    ...SHAPES3.map(([k, l]) => ({ label: l, run: () => { snapshot(); addObject(makeObject('3d', l, { shape: k })); touch(); A.objectChanged(); } })),
    'sep', { label: 'Import OBJ…', run: () => { snapshot(); addObject(makeObject('3d', 'Model', { shape: 'custom' })); A.objectChanged(); A.importOBJ(); } },
  ]) }) as HTMLButtonElement;
  const addT = h('button', { class: 'btn', type: 'button', html: `${icon('plus')}<span>Text</span>`, onclick: () => A.addText() });
  const addI = h('button', { class: 'btn', type: 'button', title: 'A mesh grown from the brightest or darkest parts of a picture', html: `${icon('plus')}<span>Image</span>`, onclick: () => { snapshot(); addObject(makeObject('img')); touch(); A.objectChanged(); A.importImage(); } });
  const addS = h('button', { class: 'btn', type: 'button', title: 'An SVG shown as it is on the canvas, for type and graphics on top of the mesh. Not editable here.', html: `${icon('plus')}<span>SVG</span>`, onclick: () => { snapshot(); addObject(makeObject('svg')); touch(); A.objectChanged(); A.importSvg(); } });
  return h('div', { class: 'groups-wrap' }, list, h('div', { class: 'btns five' }, add2, addT, add3, addI, addS), h('p', { class: 'hint' }, 'Each object has its own points, colours and look. Top of the list is in front. You can also drop a picture on the window to start an image mesh, or an SVG to add it as an SVG layer.'));
}
function moveObj(o: Obj, to: number) {
  snapshot(); syncObj();
  const i = S.objects.indexOf(o); S.objects.splice(i, 1); S.objects.splice(Math.max(0, Math.min(S.objects.length, to)), 0, o);
  touch(); invalAll(PAINT); syncInspector();
}
function removeObj(o: Obj) {
  if (S.objects.length <= 1) return;
  snapshot(); syncObj();
  const i = S.objects.indexOf(o); S.objects.splice(i, 1);
  if (o.id === S.activeId) setActive(S.objects[Math.max(0, i - 1)].id);
  touch(); invalAll(PAINT); A.objectChanged(); toast(`Deleted ${o.name}`);
}
function duplicate(o: Obj) {
  snapshot(); syncObj();
  const c = makeObject(o.kind, o.name + ' copy', clone(o.look));
  c.groups = o.groups.map((g) => ({ ...g })); c.activeGroup = o.activeGroup; c.markShape = o.markShape; c.custom = o.custom; c.image = o.image; c.svg = o.svg; c.visible = o.visible;
  c.points = o.points.map((p) => ({ ...p, id: S.nextId++ }));
  if (o.kind === 'text') c.tAt = o.tAt ? [...o.tAt] : [c.look.tX, c.look.tY];
  setActive(o.id); addObject(c); touch(); A.objectChanged();
}
/** After the shape changes, move the points onto the new surface. */
A.snapShape = () => { if (!S.points.length) return; snapshot(); snapToModel(objModel()); inval(BUILD); touch(); };
A.importOBJ = async () => {
  try {
    const f = await pickFile([{ name: 'OBJ model', extensions: ['obj'] }], 'text');
    if (!f) { if (P.shape === 'custom' && !S.obj.custom) { P.shape = 'sphere'; syncInspector(); inval(BUILD); } return; }
    S.obj.custom = parseOBJ(f.text!, f.name); P.shape = 'custom';
    if (S.obj.name.startsWith('Model') || S.obj.name.startsWith('Shape')) S.obj.name = S.obj.custom.name;
    if (S.points.length) snapToModel(objModel());
    syncInspector(); inval(BUILD); touch(); toast(`Imported ${S.obj.custom.name} (${S.obj.custom.f.length / 3} triangles)`);
  } catch (err) { toast((err as Error).message, true); }
};
/* ---------- image objects ---------- */
const IMG_FILTER = [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }];
function imgNote() {
  const el = document.getElementById('imgNote'); if (!el) return;
  const im = S.obj.image;
  el.innerHTML = im ? `<b>${im.name.replace(/[<>&]/g, '')}</b> · ${im.w} × ${im.h} px · ${S.points.length} points` : 'No picture yet. <b>Import image…</b> or drop a picture on the window.';
}
/** Put a picture into the loaded image object, fit it to the canvas and spread points over it. */
async function setImage(dataUrl: string, fileName: string) {
  const img = await prepareImage(dataUrl, fileName);
  S.obj.image = img; fitImage(img, P);
  if (/^Image( \d+)?$/.test(S.obj.name)) S.obj.name = img.name || S.obj.name;
  await imageReady(S.obj);
  const n = generateImagePoints();
  inval(BUILD); touch(); emit(); syncInspector();
  toast(n > 0 ? `Spread ${n} points over the ${P.iMode === 'dark' ? 'darkest' : 'brightest'} areas. Threshold and Spacing change them.` : 'No part of the picture passes the threshold yet. Try moving Threshold.');
}
A.importImage = async () => {
  if (!isImg()) return;
  try {
    const f = await pickFile(IMG_FILTER, 'dataurl'); if (!f) { syncInspector(); return; }
    if (S.points.length) snapshot();
    await setImage(f.dataUrl!, f.name);
  } catch (err) { toast((err as Error).message, true); }
};
/** A picture dropped on the window: put it in the active image object if it has none yet, otherwise start a new one. */
A.dropImage = async (dataUrl: string, name: string) => {
  try {
    snapshot();
    if (!(isImg() && !S.obj.image)) { addObject(makeObject('img')); A.objectChanged(); }
    await setImage(dataUrl, name);
  } catch (err) { toast((err as Error).message, true); }
};
let lastRegen = 0, regenQueued = false;
/** Build feel presets: tug, bounce and spring speed together. */
function buildFeel(tug: number, bounce: number, hz: number) { Object.assign(P, { aTug: tug, aBounce: bounce, aSnapHz: hz }); syncInspector(); inval(LK); touch(); }
/** Spread the points over the mask again. `live` comes from dragging a setting: one undo step per gesture, at most once a frame. */
A.regenImage = (live: boolean) => {
  if (!isImg()) return;
  if (!S.obj.image) { if (!live) A.importImage(); return; }
  const now = performance.now();
  if (!live || now - lastRegen > 700) snapshot();
  lastRegen = now;
  if (regenQueued) return;
  regenQueued = true;
  requestAnimationFrame(() => {
    regenQueued = false;
    if (!isImg()) return;
    const n = generateImagePoints();
    if (n < 0) { toast('The picture is still loading. Try again in a moment.'); return; }
    inval(BUILD); touch(); emit(); imgNote();
  });
};
A.fitImage = () => { if (!S.obj.image) return; fitImage(S.obj.image, P); syncInspector(); inval(PAINT); touch(); regen(); };
void withObject;

/* ---------- SVG layers ---------- */
function svgNote() {
  const el = document.getElementById('svgNote'); if (!el) return;
  const sv = S.obj.svg;
  el.innerHTML = sv ? `<b>${sv.name.replace(/[<>&]/g, '')}</b> · ${Math.round(sv.w)} × ${Math.round(sv.h)}` : 'No SVG yet. <b>Import SVG…</b> or drop an .svg file on the window.';
}
/** Put an SVG into the loaded SVG layer and fit it to the canvas. */
function setSvg(text: string, fileName: string) {
  const sv = prepareSvg(text, fileName);
  S.obj.svg = sv; fitSvg(sv, P);
  if (/^SVG( \d+)?$/.test(S.obj.name)) S.obj.name = sv.name || S.obj.name;
  inval(PAINT); touch(); emit(); syncInspector();
}
A.importSvg = async () => {
  if (S.obj.kind !== 'svg') return;
  try {
    const f = await pickFile([{ name: 'SVG', extensions: ['svg'] }], 'text'); if (!f) { syncInspector(); return; }
    snapshot(); setSvg(f.text!, f.name);
  } catch (err) { toast((err as Error).message, true); }
};
/** An SVG dropped on the window: put it in the active SVG layer if it is empty, otherwise add a new layer on top. */
A.dropSvg = (text: string, name: string) => {
  try {
    const sv = prepareSvg(text, name); // check it first, so a broken file adds no empty layer
    snapshot();
    if (!(S.obj.kind === 'svg' && !S.obj.svg)) { addObject(makeObject('svg')); A.objectChanged(); }
    setSvg(sv.text, name);
  } catch (err) { toast((err as Error).message, true); }
};
A.fitSvg = () => { if (!S.obj.svg) return; fitSvg(S.obj.svg, P); syncInspector(); inval(PAINT); touch(); };
/** Sections an SVG layer shows: it has no points or look, only its place, the canvas and export. */
const SVG_SECS = new Set(['objects', 'anim', 'animexport', 'canvas', 'svglayer', 'view', 'export']);

export function buildInspector(root: HTMLElement) {
  root.innerHTML = ''; binds.length = 0;
  for (const sec of SCHEMA) {
    if (sec.mode !== 'both' && (sec.mode || 'design') !== S.mode) continue;
    if (sec.kind && sec.kind !== S.obj.kind) continue;
    if (S.obj.kind === 'svg' && !SVG_SECS.has(sec.id)) continue;
    const closed = openState[sec.id] !== undefined ? !openState[sec.id] : !!sec.closed;
    const body = h('div', { class: 'body' });
    const hb = h('button', { type: 'button', 'aria-expanded': String(!closed), html: `${sec.title}<svg viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3"/></svg>` });
    const el = h('section', { class: 'sec' + (closed ? ' closed' : ''), 'data-sec': sec.id }, h('h2', {}, hb), body);
    hb.onclick = () => { const c = el.classList.toggle('closed'); hb.setAttribute('aria-expanded', String(!c)); openState[sec.id] = !c; try { localStorage.setItem('cm-open2', JSON.stringify(openState)); } catch { /* ignore */ } };
    sec.items.forEach((it, ii) => {
      const id = `c-${sec.id}-${ii}`;
      const onChange = () => { inval(it.dirty || PAINT, !!it.dirty); if (it.dirty) touch(); refreshVis(); it.after?.(); };
      let node: HTMLElement;
      if (it.t === 'range') node = rangeCtl(it, id, onChange);
      else if (it.t === 'color') node = colorCtl(it, id, onChange);
      else if (it.t === 'select') {
        const sl = h('select', { class: 'inp', id }, ...it.opts.filter(([v]: string[]) => isImg() || !IMG_ONLY.has(v)).map(([v, l]: string[]) => h('option', { value: v }, l))) as HTMLSelectElement;
        sl.onchange = () => { P[it.k] = it.num ? +sl.value : sl.value; onChange(); };
        binds.push(() => { sl.value = String(P[it.k]); });
        node = h('div', { class: 'row' }, h('label', { class: 'lbl', for: id }, it.label), sl);
      } else if (it.t === 'seg') {
        node = h('div', { class: 'seg', role: 'group' }, ...it.opts.map(([v, l]: string[]) => h('button', { type: 'button', 'data-v': v, onclick: () => { P[it.k] = v; binds.forEach((f) => f()); onChange(); } }, l)));
        binds.push(() => node.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.v === P[it.k]))));
      } else if (it.t === 'check') {
        const c = h('input', { type: 'checkbox', id }) as HTMLInputElement;
        c.onchange = () => { P[it.k] = c.checked; onChange(); };
        binds.push(() => { c.checked = P[it.k]; });
        node = h('label', { class: 'check' }, c, it.label);
      } else if (it.t === 'gradient') node = gradientEditor((f) => binds.push(f));
      else if (it.t === 'curve') node = curveEditor((f) => binds.push(f));
      else if (it.t === 'groups') node = groupsCtl();
      else if (it.t === 'objects') node = objectsCtl();
      else if (it.t === 'font') node = fontCtl();
      else if (it.t === 'textarea') node = textareaCtl();
      else if (it.t === 'textfont') node = textFontCtl();
      else if (it.t === 'tgroup') node = textGroupCtl();
      else if (it.t === 'markshape') node = markShapeCtl();
      else if (it.t === 'ballicon') node = ballIconCtl();
      else if (it.t === 'presets') node = h('div', { class: 'presets-row' }, ...PRESETS.map((p, i) => h('button', { class: 'btn', type: 'button', 'data-tip': p.tip + '. Keeps your colours.', onclick: () => applyPreset(i) }, p.name)));
      else if (it.t === 'buttons') node = h('div', { class: 'btns' }, ...it.items.map(([l, fn, cls]: any[]) => h('button', { class: 'btn ' + (cls || ''), type: 'button', onclick: fn }, l)));
      else if (it.t === 'size') {
        const w = h('input', { class: 'inp num', type: 'number', min: 16, max: 16000, 'aria-label': 'Canvas width' }) as HTMLInputElement;
        const hh = h('input', { class: 'inp num', type: 'number', min: 16, max: 16000, 'aria-label': 'Canvas height' }) as HTMLInputElement;
        const apply = () => A.resizeArtboard(clamp(Math.round(+w.value || P.W), 16, 16000), clamp(Math.round(+hh.value || P.H), 16, 16000));
        w.onchange = apply; hh.onchange = apply;
        const swap = h('button', { class: 'icon-btn', type: 'button', title: 'Swap width and height', 'aria-label': 'Swap width and height', html: icon('swap'), onclick: () => A.resizeArtboard(P.H, P.W) });
        binds.push(() => { w.value = String(P.W); hh.value = String(P.H); });
        node = h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Size'), h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr 28px', gap: '6px' } }, w, hh, swap));
      } else node = h('p', { class: 'hint', html: it.html, id: it.id || null });
      const tip = it.title || (it.k && TIPS[it.k]) || (it.t === 'size' ? 'Canvas size in px. Painted points and shapes scale with it.' : '');
      if (tip) { node.dataset.tip = tip; if (it.t === 'range') node.dataset.tipMore = 'Drag the name sideways to adjust. Hold Shift for fine steps.'; }
      it._el = node;
      body.append(node);
    });
    root.append(el);
  }
  syncInspector();
  attachTips(root);
}

/* ---------- hover tips ---------- */
let tipEl: HTMLDivElement | null = null, tipT = 0;
function attachTips(root: HTMLElement) {
  if ((root as any)._tips) return; (root as any)._tips = true;
  const hide = () => { clearTimeout(tipT); tipEl?.classList.remove('on'); };
  root.addEventListener('pointerover', (e) => {
    const t = (e.target as HTMLElement).closest('[data-tip]') as HTMLElement | null;
    clearTimeout(tipT);
    if (!t) { tipEl?.classList.remove('on'); return; }
    tipT = window.setTimeout(() => {
      if (!tipEl) { tipEl = h('div', { class: 'ptip', role: 'tooltip' }); document.body.append(tipEl); }
      tipEl.innerHTML = '';
      tipEl.append(h('div', {}, t.dataset.tip!), t.dataset.tipMore ? h('div', { class: 'more' }, t.dataset.tipMore) : '');
      const r = t.getBoundingClientRect(), pr = root.getBoundingClientRect();
      tipEl.style.top = Math.max(8, Math.min(innerHeight - 8 - 120, r.top + r.height / 2 - 18)) + 'px';
      tipEl.style.right = innerWidth - pr.left + 8 + 'px';
      tipEl.classList.add('on');
    }, 420);
  });
  root.addEventListener('pointerleave', hide);
  root.addEventListener('pointerdown', hide);
  root.addEventListener('scroll', hide, true);
}

export function refreshVis() { for (const sec of SCHEMA) for (const it of sec.items) if (it.show && it._el) it._el.hidden = !it.show(); }
export function syncInspector() {
  binds.forEach((f) => f()); refreshVis();
  const note = document.getElementById('objNote');
  if (note && is3D()) note.innerHTML = P.shape === 'custom' && S.obj.custom ? `Model: <b>${S.obj.custom.name}</b>, ${S.obj.custom.f.length / 3} triangles.` : 'Changing the shape moves the painted points onto the new one.';
  if (isImg()) imgNote();
  if (S.obj.kind === 'svg') svgNote();
}
