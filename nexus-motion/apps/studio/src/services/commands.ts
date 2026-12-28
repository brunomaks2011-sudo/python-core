/**
 * Command registry. Menus, the command palette, toolbar buttons and keyboard shortcuts all
 * run the same commands, so every action is reachable from everywhere and testable.
 */
import { CompositionEvaluator, Space, evenMotionSpeed, findLayer, generatorRegistry, getLayerType, layerCanSound, layerKeyframeTimes, roundTo, setLayerProp, smoothMotionPath, straightenMotionPath, type GeneratorDescriptor, type Layer, type LayerType, type Vec3 } from '@nexus/core';
import * as A from '../state/actions';
import { doc, useDoc } from '../state/doc';
import { editor, useEditor, viewMetrics, type Tool } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { pickAndImport } from './assets';
import { platform } from '../platform';
import { openDocs } from './docs';
import { engineHost } from './engineHost';
import { usePlugins } from './plugins';
import { allTools, insertGenerator, installPluginFiles, newPlugin, startTool, toolCommand, toolLabel, toolReady } from './pluginTools';
import { projectService } from './project';
import { deleteItems, newFolder, removeUnusedFiles } from './projectItems';
import { scripts } from './scripts';
import { layout, PANEL_TITLES } from './layout';
import { detach } from './ai/chat';
import { openHub, useHub } from './ai/hub';
import { TEMPLATES, buildTemplate } from './ai/templates';
import { counted } from './format';

export interface Command {
  id: string;
  label: string;
  category: string;
  /** e.g. "Mod+S", "Shift+Alt+D", "Space", "[" */
  shortcut?: string;
  /** A second shortcut. */
  also?: string;
  run: () => void | Promise<unknown>;
  enabled?: () => boolean;
  checked?: () => boolean;
}

const registry = new Map<string, Command>();

export function register(cmds: Command[]): void {
  for (const c of cmds) registry.set(c.id, c);
}

export function unregister(ids: Iterable<string>): void {
  for (const id of ids) registry.delete(id);
}

export function command(id: string): Command | undefined {
  return registry.get(id);
}

export function allCommands(): Command[] {
  return [...registry.values()];
}

export function run(id: string): void {
  const c = registry.get(id);
  if (!c) return;
  if (c.enabled && !c.enabled()) return;
  try {
    const r = c.run();
    if (r instanceof Promise) r.catch((e) => ui.toast(`${c.label} failed`, 'error', { detail: String(e?.message ?? e) }));
  } catch (e) {
    ui.toast(`${c.label} failed`, 'error', { detail: String((e as Error)?.message ?? e) });
  }
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function formatShortcut(s?: string): string {
  if (!s) return '';
  return s
    .split('+')
    .map((k) => (k === 'Mod' ? (isMac ? '⌘' : 'Ctrl') : k === 'Alt' ? (isMac ? '⌥' : 'Alt') : k === 'Shift' ? (isMac ? '⇧' : 'Shift') : k))
    .join(isMac ? '' : '+');
}

/* ------------------------------------------------------------------ helpers */

const sel = () => useEditor.getState().selection;
const hasComp = () => !!editor.comp();
const hasLayers = () => sel().layers.length > 0;
const hasKeys = () => sel().keys.length > 0;
/** Items of the project stay selected while people work elsewhere, so the panel has to be in use too. */
const hasItems = () => sel().items.length > 0 && layout.isActive('project');
const oneLayer = () => sel().layers.length === 1;
const hasOwnTime = () => A.withOwnTime(sel().layers).length > 0;
const selectedLayer = () => {
  const comp = editor.comp();
  return comp && oneLayer() ? findLayer(comp, sel().layers[0]) : undefined;
};

/** Selected layers that go from one keyframe to another. */
const hasMotionPath = () => {
  const comp = editor.comp();
  return !!comp && sel().layers.some((id) => {
    const t = findLayer(comp, id)?.transform;
    return [t?.position, t?.positionX, t?.positionY].some((p) => (p?.keyframes?.length ?? 0) > 1);
  });
};

function addLayerCmd(type: LayerType, label: string, shortcut?: string, init: A.AddLayerOptions = {}): Command {
  return { id: `layer.new.${type}${init.name ? `.${init.name}` : ''}`, label, category: 'Layer ▸ New', shortcut, run: () => void A.addLayer(type, init), enabled: hasComp };
}

function jumpKeyframe(dir: 1 | -1) {
  const comp = editor.comp();
  if (!comp) return;
  const ids = sel().layers.length ? sel().layers : comp.layers.map((l) => l.id);
  const t = editor.time();
  const times = ids.flatMap((id) => {
    const l = findLayer(comp, id);
    return l ? layerKeyframeTimes(l) : [];
  });
  const eps = 0.5 / comp.fps;
  const target = dir > 0 ? Math.min(...times.filter((x) => x > t + eps)) : Math.max(...times.filter((x) => x < t - eps));
  if (Number.isFinite(target)) editor.setFrameTime(target);
}

/** The 3D object, effect or mask that is selected in the layer. */
function selectedPart(): { kind: 'object' | 'effect' | 'mask'; layer: Layer; id: string } | null {
  const layer = selectedLayer();
  const { object, effect, mask } = sel();
  if (!layer) return null;
  if (layer.objects?.some((o) => o.id === object?.objectId)) return { kind: 'object', layer, id: object!.objectId };
  if (layer.effects.some((e) => e.id === effect?.effectId)) return { kind: 'effect', layer, id: effect!.effectId };
  if (layer.masks.some((m) => m.id === mask?.maskId)) return { kind: 'mask', layer, id: mask!.maskId };
  return null;
}

/** What was selected last: items of the project, keyframes, a part of a layer, or layers. */
function deleteSelected(): void | Promise<void> {
  if (hasItems()) return deleteItems();
  const part = selectedPart();
  if (hasKeys()) A.deleteKeys();
  else if (part) ({ object: A.removeObject3D, effect: A.removeEffect, mask: A.removeMask })[part.kind](part.layer.id, part.id);
  else A.deleteLayers();
}

function duplicateSelected(): void {
  const part = selectedPart();
  if (part) ({ object: A.duplicateObject3D, effect: A.duplicateEffect, mask: A.duplicateMask })[part.kind](part.layer.id, part.id);
  else A.duplicateLayers();
}

/** Turn the camera of the 3D layer to the selected object. From now on it orbits around it. */
function aimCamera(): void {
  const part = selectedPart();
  const place = part?.kind === 'object' ? engineHost.scene3d(part.layer.id)?.place(part.id) : null;
  if (place) A.setProp([part!.layer.id], 'props.cameraTarget', Space.column(place.matrix, 3).map((n) => roundTo(n, 1000)), { label: 'Aim camera' });
}

function setTool(tool: Tool) {
  editor.setTool(tool);
}

/* ------------------------------------------------------------------ built-in commands */

register([
  // File
  { id: 'file.new', label: 'New Project', category: 'File', shortcut: 'Mod+Alt+N', run: () => projectService.newProject() },
  { id: 'file.newExample', label: 'New Project with a Starter Scene', category: 'File', run: () => projectService.newProject({ example: true }) },
  { id: 'file.showreel', label: 'Open the Showreel', category: 'File', run: () => projectService.openShowreel() },
  { id: 'file.open', label: 'Open Project File…', category: 'File', shortcut: 'Mod+O', run: () => projectService.openFile() },
  { id: 'file.welcome', label: 'Welcome Screen and Recent Projects…', category: 'File', run: () => ui.open({ id: 'welcome' }) },
  { id: 'file.save', label: 'Save', category: 'File', shortcut: 'Mod+S', run: () => projectService.save() },
  { id: 'file.saveAs', label: 'Save As…', category: 'File', shortcut: 'Mod+Shift+S', run: () => projectService.save({ saveAs: true }) },
  { id: 'file.saveVersion', label: 'Save Version…', category: 'File', run: () => projectService.saveVersion() },
  { id: 'file.versions', label: 'Version History…', category: 'File', run: () => ui.open({ id: 'versions' }), enabled: () => !!useDoc.getState().fileId },
  { id: 'file.import', label: 'Import Files…', category: 'File', shortcut: 'Mod+I', run: () => pickAndImport() },
  { id: 'file.newFolder', label: 'New Folder…', category: 'File', run: () => newFolder() },
  { id: 'file.removeUnused', label: 'Remove Unused Files', category: 'File', run: () => removeUnusedFiles(), enabled: () => useDoc.getState().project.assets.length > 0 },
  { id: 'file.exportProject', label: platform.kind === 'desktop' ? 'Collect Project and Media…' : 'Export Project File (.nexus)…', category: 'File', run: () => projectService.exportProjectFile() },
  { id: 'file.render', label: 'Export / Add to Render Queue…', category: 'File', shortcut: 'Mod+M', run: () => ui.open({ id: 'export', compId: editor.comp()!.id }), enabled: hasComp },
  { id: 'file.snapshot', label: 'Save Frame as PNG', category: 'File', shortcut: 'Mod+Alt+S', run: () => saveSnapshot(), enabled: hasComp },
  { id: 'file.settings', label: 'Settings…', category: 'File', shortcut: 'Mod+,', run: () => ui.open({ id: 'settings' }) },
  ...(platform.kind === 'desktop' ? [{ id: 'file.quit', label: 'Quit', category: 'File', shortcut: 'Mod+Q', run: () => window.close() }] : []),

  // Edit
  { id: 'edit.undo', label: 'Undo', category: 'Edit', shortcut: 'Mod+Z', run: () => void announce('Undo', doc.undo()), enabled: () => useDoc.getState().past.length > 0 || !!useDoc.getState().txn },
  { id: 'edit.redo', label: 'Redo', category: 'Edit', shortcut: 'Mod+Shift+Z', run: () => void announce('Redo', doc.redo()), enabled: () => useDoc.getState().future.length > 0 },
  { id: 'edit.copy', label: 'Copy', category: 'Edit', shortcut: 'Mod+C', run: () => (hasKeys() ? ui.status(`Copied ${counted(A.copyKeys(), 'keyframe')}`) : ui.status(`Copied ${counted(A.copyLayers(), 'layer')}`)) },
  { id: 'edit.cut', label: 'Cut', category: 'Edit', shortcut: 'Mod+X', run: () => ui.status(`Cut ${counted(A.cutLayers(), 'layer')}`), enabled: hasLayers },
  { id: 'edit.paste', label: 'Paste', category: 'Edit', shortcut: 'Mod+V', run: () => void (A.pasteKeys() || A.pasteLayers()), enabled: hasComp },
  { id: 'edit.duplicate', label: 'Duplicate', category: 'Edit', shortcut: 'Mod+D', run: () => duplicateSelected(), enabled: hasLayers },
  { id: 'edit.delete', label: 'Delete', category: 'Edit', shortcut: 'Delete', also: 'Backspace', run: () => deleteSelected(), enabled: () => hasKeys() || hasLayers() || hasItems() },
  { id: 'edit.selectAll', label: 'Select All Layers', category: 'Edit', shortcut: 'Mod+A', run: () => editor.selectLayers(editor.comp()?.layers.map((l) => l.id) ?? []), enabled: hasComp },
  { id: 'edit.deselect', label: 'Deselect All', category: 'Edit', shortcut: 'Mod+Shift+A', run: () => editor.clearSelection() },
  { id: 'edit.palette', label: 'Command Palette…', category: 'Edit', shortcut: 'Mod+K', also: 'Mod+Shift+P', run: () => useUI.setState({ paletteOpen: true }) },

  // Composition
  { id: 'comp.new', label: 'New Composition…', category: 'Composition', shortcut: 'Mod+N', run: () => ui.open({ id: 'new-comp' }) },
  { id: 'comp.settings', label: 'Composition Settings…', category: 'Composition', shortcut: 'Mod+Shift+K', run: () => ui.open({ id: 'comp-settings', compId: editor.comp()!.id }), enabled: hasComp },
  { id: 'comp.duplicate', label: 'Duplicate Composition', category: 'Composition', run: () => void A.duplicateComposition(editor.comp()!.id), enabled: hasComp },
  { id: 'comp.workAreaStart', label: 'Set Work Area Start to Playhead', category: 'Composition', shortcut: 'B', run: () => A.setWorkArea(editor.time(), editor.comp()!.workArea[1]), enabled: hasComp },
  { id: 'comp.workAreaEnd', label: 'Set Work Area End to Playhead', category: 'Composition', shortcut: 'N', run: () => A.setWorkArea(editor.comp()!.workArea[0], editor.time() + 1 / editor.comp()!.fps), enabled: hasComp },
  { id: 'comp.workAreaReset', label: 'Reset Work Area', category: 'Composition', run: () => A.setWorkArea(0, editor.comp()!.duration), enabled: hasComp },
  { id: 'comp.marker', label: 'Add Marker at Playhead', category: 'Composition', shortcut: 'M', run: () => A.addMarker(), enabled: hasComp },
  { id: 'comp.code', label: 'Edit Composition as Code', category: 'Composition', run: () => editor.openTab(`comp-code:${editor.comp()!.id}`), enabled: hasComp },

  // Layer
  addLayerCmd('text', 'Text', 'Mod+Alt+Shift+T'),
  addLayerCmd('solid', 'Solid', 'Mod+Y'),
  addLayerCmd('shape', 'Rectangle', undefined, { name: 'Rectangle', props: { shape: 'rectangle' } }),
  addLayerCmd('shape', 'Ellipse', undefined, { name: 'Ellipse', props: { shape: 'ellipse' } }),
  addLayerCmd('shape', 'Star', undefined, { name: 'Star', props: { shape: 'star' } }),
  addLayerCmd('shape', 'Polygon', undefined, { name: 'Polygon', props: { shape: 'polygon', points: 6 } }),
  addLayerCmd('null', 'Null Object', 'Mod+Alt+Shift+Y'),
  addLayerCmd('adjustment', 'Adjustment Layer', 'Mod+Alt+Y'),
  addLayerCmd('camera', 'Camera', 'Mod+Alt+Shift+C'),
  addLayerCmd('particles', 'Particle Emitter'),
  addLayerCmd('shader', 'Shader (GLSL)'),
  { id: 'layer.new.scene3d', label: '3D Scene', category: 'Layer ▸ New', run: () => void A.addScene3D('box'), enabled: hasComp },
  { id: 'layer.new.text3d', label: '3D Text', category: 'Layer ▸ New', run: () => void A.addScene3D('text3d'), enabled: hasComp },
  addLayerCmd('group', 'Group'),
  { id: 'layer.group', label: 'Group Layers', category: 'Layer', shortcut: 'Mod+G', run: () => void A.groupLayers(), enabled: hasLayers },
  { id: 'layer.ungroup', label: 'Ungroup', category: 'Layer', shortcut: 'Mod+Shift+G', run: ungroup, enabled: () => sel().layers.some((id) => findLayer(editor.comp()!, id)?.type === 'group') },
  { id: 'layer.precompose', label: 'Pre-compose…', category: 'Layer', shortcut: 'Mod+Shift+C', run: () => void A.precompose(), enabled: hasLayers },
  { id: 'layer.plane3d', label: 'Put on a 3D Plane', category: 'Layer', run: () => void A.putOnPlane(), enabled: hasLayers },
  { id: 'layer.split', label: 'Split Layer at Playhead', category: 'Layer', shortcut: 'Mod+Shift+D', run: () => A.splitLayers(), enabled: hasLayers },
  { id: 'layer.inToPlayhead', label: 'Move In Point to Playhead', category: 'Layer', shortcut: '[', run: () => A.setLayerTiming(sel().layers, 'in', editor.time(), false), enabled: hasLayers },
  { id: 'layer.outToPlayhead', label: 'Move Out Point to Playhead', category: 'Layer', shortcut: ']', run: () => A.setLayerTiming(sel().layers, 'out', editor.time() + 1 / (editor.comp()?.fps ?? 30), false), enabled: hasLayers },
  { id: 'layer.trimIn', label: 'Trim In Point to Playhead', category: 'Layer', shortcut: 'Alt+[', run: () => A.setLayerTiming(sel().layers, 'in', editor.time(), true), enabled: hasLayers },
  { id: 'layer.trimOut', label: 'Trim Out Point to Playhead', category: 'Layer', shortcut: 'Alt+]', run: () => A.setLayerTiming(sel().layers, 'out', editor.time() + 1 / (editor.comp()?.fps ?? 30), true), enabled: hasLayers },
  { id: 'layer.front', label: 'Bring to Front', category: 'Layer ▸ Arrange', shortcut: 'Mod+Shift+]', run: () => A.arrangeLayers('front'), enabled: hasLayers },
  { id: 'layer.forward', label: 'Bring Forward', category: 'Layer ▸ Arrange', shortcut: 'Mod+]', run: () => A.arrangeLayers('forward'), enabled: hasLayers },
  { id: 'layer.backward', label: 'Send Backward', category: 'Layer ▸ Arrange', shortcut: 'Mod+[', run: () => A.arrangeLayers('backward'), enabled: hasLayers },
  { id: 'layer.back', label: 'Send to Back', category: 'Layer ▸ Arrange', shortcut: 'Mod+Shift+[', run: () => A.arrangeLayers('back'), enabled: hasLayers },
  { id: 'layer.hide', label: 'Toggle Visibility', category: 'Layer', run: () => A.toggleLayers(sel().layers), enabled: oneLayer },
  { id: 'layer.mute', label: 'Toggle Mute', category: 'Layer', run: () => A.setLayerFields(sel().layers, { muted: !selectedLayer()?.muted }, 'Toggle mute'), enabled: () => oneLayer() && layerCanSound(selectedLayer()!) },
  { id: 'layer.solo', label: 'Toggle Solo', category: 'Layer', run: () => A.setLayerFields(sel().layers, { solo: !selectedLayer()?.solo }), enabled: oneLayer },
  { id: 'layer.lock', label: 'Toggle Lock', category: 'Layer', shortcut: 'Mod+L', run: () => A.setLayerFields(sel().layers, { locked: !selectedLayer()?.locked }), enabled: oneLayer },
  { id: 'layer.timeRemap', label: 'Enable / Disable Time Remapping', category: 'Layer', shortcut: 'Mod+Alt+T', run: () => A.toggleTimeRemap(sel().layers), enabled: hasOwnTime },
  { id: 'layer.freeze', label: 'Freeze Frame at Playhead', category: 'Layer', run: () => A.freezeLayers(sel().layers), enabled: hasOwnTime },
  { id: 'layer.reverse', label: 'Reverse', category: 'Layer', shortcut: 'Mod+Alt+R', run: reverse, enabled: hasLayers },
  { id: 'layer.separate', label: 'Separate Position Dimensions', category: 'Layer', run: () => A.toggleSeparatePosition(sel().layers[0]), enabled: oneLayer },
  { id: 'layer.orient', label: 'Orient to Path', category: 'Layer', shortcut: 'Mod+Alt+O', run: () => A.toggleOrient(sel().layers), enabled: hasLayers, checked: () => A.isOriented(sel().layers) },
  { id: 'layer.mask', label: 'New Mask (Rectangle)', category: 'Layer', shortcut: 'Mod+Shift+N', run: () => void A.addMask(sel().layers[0], 'rect'), enabled: () => !!getLayerType(selectedLayer()?.type ?? '')?.masks },
  { id: 'layer.aimCamera', label: 'Aim 3D Camera at Selected Object', category: 'Layer', run: aimCamera, enabled: () => selectedPart()?.kind === 'object' },
  { id: 'layer.detach', label: 'Detach from Script (bake)', category: 'Layer', run: () => A.detachFromScript(sel().layers), enabled: () => hasLayers() && sel().layers.some((id) => !!findLayer(editor.comp()!, id)?.script) },

  // Keyframes
  { id: 'key.easyEase', label: 'Easy Ease', category: 'Animation', shortcut: 'F9', run: () => A.easyEaseKeys(sel().keys, 'both'), enabled: hasKeys },
  { id: 'key.easyEaseIn', label: 'Easy Ease In', category: 'Animation', shortcut: 'Shift+F9', run: () => A.easyEaseKeys(sel().keys, 'in'), enabled: hasKeys },
  { id: 'key.easyEaseOut', label: 'Easy Ease Out', category: 'Animation', shortcut: 'Mod+Shift+F9', run: () => A.easyEaseKeys(sel().keys, 'out'), enabled: hasKeys },
  { id: 'key.linear', label: 'Linear Interpolation', category: 'Animation', run: () => A.setKeysEasing(sel().keys, { type: 'linear' }), enabled: hasKeys },
  { id: 'key.hold', label: 'Toggle Hold Keyframe', category: 'Animation', shortcut: 'Mod+Alt+H', run: () => A.toggleHold(sel().keys), enabled: hasKeys },
  { id: 'key.reverse', label: 'Reverse Keyframes', category: 'Animation', run: () => A.reverseKeys(sel().keys), enabled: () => sel().keys.length > 1 },
  { id: 'key.smoothPath', label: 'Smooth Motion Path', category: 'Animation', run: () => A.editMotionPaths('Smooth motion path', smoothMotionPath), enabled: hasMotionPath },
  { id: 'key.straightPath', label: 'Straighten Motion Path', category: 'Animation', run: () => A.editMotionPaths('Straighten motion path', straightenMotionPath), enabled: hasMotionPath },
  { id: 'key.evenSpeed', label: 'Even Out Speed Along Path', category: 'Animation', run: () => A.editMotionPaths('Even out speed', evenMotionSpeed), enabled: hasMotionPath },
  { id: 'key.next', label: 'Go to Next Keyframe', category: 'Animation', shortcut: 'K', run: () => jumpKeyframe(1), enabled: hasComp },
  { id: 'key.prev', label: 'Go to Previous Keyframe', category: 'Animation', shortcut: 'J', run: () => jumpKeyframe(-1), enabled: hasComp },
  { id: 'key.graph', label: 'Toggle Graph Editor', category: 'Animation', shortcut: 'Shift+F3', run: () => editor.timeline({ graph: !useEditor.getState().timeline.graph }), checked: () => useEditor.getState().timeline.graph },

  // Playback & navigation
  { id: 'play.toggle', label: 'Play / Pause', category: 'Playback', shortcut: 'Space', run: () => engineHost.toggle(), enabled: hasComp },
  { id: 'play.nextFrame', label: 'Next Frame', category: 'Playback', shortcut: 'PageDown', also: 'Mod+ArrowRight', run: () => editor.stepFrames(1) },
  { id: 'play.prevFrame', label: 'Previous Frame', category: 'Playback', shortcut: 'PageUp', also: 'Mod+ArrowLeft', run: () => editor.stepFrames(-1) },
  { id: 'play.next10', label: 'Forward 10 Frames', category: 'Playback', shortcut: 'Shift+PageDown', run: () => editor.stepFrames(10) },
  { id: 'play.prev10', label: 'Back 10 Frames', category: 'Playback', shortcut: 'Shift+PageUp', run: () => editor.stepFrames(-10) },
  { id: 'play.start', label: 'Go to Start', category: 'Playback', shortcut: 'Home', run: () => editor.setTime(0) },
  { id: 'play.end', label: 'Go to End', category: 'Playback', shortcut: 'End', run: () => editor.setTime(Infinity) },
  { id: 'play.mute', label: 'Mute Preview', category: 'Playback', run: () => editor.sound({ muted: !useEditor.getState().sound.muted }), checked: () => useEditor.getState().sound.muted },
  { id: 'play.loop', label: 'Loop Playback', category: 'Playback', run: () => useEditor.setState((s) => ({ loop: !s.loop })), checked: () => useEditor.getState().loop },

  // Tools
  { id: 'tool.select', label: 'Selection Tool', category: 'Tools', shortcut: 'V', run: () => setTool('select') },
  { id: 'tool.hand', label: 'Hand Tool', category: 'Tools', shortcut: 'H', run: () => setTool('hand') },
  { id: 'tool.zoom', label: 'Zoom Tool', category: 'Tools', shortcut: 'Z', run: () => setTool('zoom') },
  { id: 'tool.rotate', label: 'Rotation Tool', category: 'Tools', shortcut: 'W', run: () => setTool('rotate') },
  { id: 'tool.anchor', label: 'Anchor Point Tool', category: 'Tools', shortcut: 'Y', run: () => setTool('anchor') },
  { id: 'tool.rect', label: 'Rectangle Tool', category: 'Tools', shortcut: 'Q', run: () => setTool(useEditor.getState().tool === 'rect' ? 'ellipse' : useEditor.getState().tool === 'ellipse' ? 'star' : 'rect') },
  { id: 'tool.pen', label: 'Pen Tool', category: 'Tools', shortcut: 'G', run: () => setTool('pen') },
  { id: 'tool.text', label: 'Text Tool', category: 'Tools', shortcut: 'T', run: () => setTool('text') },
  { id: 'tool.orbit', label: '3D Camera Tool', category: 'Tools', shortcut: 'O', run: () => setTool('orbit') },

  // View
  { id: 'view.fit', label: 'Fit Composition in Viewer', category: 'View', shortcut: 'Shift+/', run: () => editor.viewer({ zoom: 'fit', pan: [0, 0] }) },
  { id: 'view.100', label: 'Zoom 100%', category: 'View', shortcut: '/', run: () => editor.viewer({ zoom: 1, pan: [0, 0] }) },
  { id: 'view.zoomIn', label: 'Zoom In', category: 'View', shortcut: '.', run: () => zoomBy(1.25) },
  { id: 'view.zoomOut', label: 'Zoom Out', category: 'View', shortcut: ',', run: () => zoomBy(0.8) },
  { id: 'view.grid', label: 'Show Grid', category: 'View', shortcut: "Mod+'", run: () => editor.viewer({ grid: !useEditor.getState().viewer.grid }), checked: () => useEditor.getState().viewer.grid },
  { id: 'view.safe', label: 'Show Title/Action Safe', category: 'View', run: () => editor.viewer({ safe: !useEditor.getState().viewer.safe }), checked: () => useEditor.getState().viewer.safe },
  { id: 'view.checker', label: 'Transparency Grid', category: 'View', run: () => editor.viewer({ checker: !useEditor.getState().viewer.checker }), checked: () => useEditor.getState().viewer.checker },
  { id: 'view.motionPaths', label: 'Show Motion Paths', category: 'View', run: () => editor.viewer({ motionPaths: !useEditor.getState().viewer.motionPaths }), checked: () => useEditor.getState().viewer.motionPaths },
  { id: 'view.timelineZoomIn', label: 'Zoom Timeline In', category: 'View', shortcut: '=', run: () => timelineZoom(1.5) },
  { id: 'view.timelineZoomOut', label: 'Zoom Timeline Out', category: 'View', shortcut: '-', run: () => timelineZoom(1 / 1.5) },
  { id: 'view.animatedOnly', label: 'Show Only Animated Properties', category: 'View', shortcut: 'U', run: () => editor.timeline({ animatedOnly: !useEditor.getState().timeline.animatedOnly }), checked: () => useEditor.getState().timeline.animatedOnly },
  { id: 'view.timelineFit', label: 'Fit Timeline', category: 'View', shortcut: 'Shift+;', run: () => editor.timeline({ pxPerSec: null, scrollX: 0 }) },

  // Scripts
  { id: 'script.newScene', label: 'New Scene Script', category: 'Code', run: () => void A.newScript('scene'), enabled: hasComp },
  { id: 'script.newModule', label: 'New Module', category: 'Code', run: () => void A.newScript('module') },
  { id: 'script.newMacro', label: 'New Macro', category: 'Code', run: () => void A.newScript('macro') },
  { id: 'script.newPlugin', label: 'New Plugin', category: 'Code', run: newPlugin },
  { id: 'script.run', label: 'Run Current Script', category: 'Code', shortcut: 'Mod+Enter', run: () => runActiveTab() },

  // AI
  { id: 'ai.hub', label: 'Open AI Hub', category: 'AI', shortcut: 'Mod+J', run: () => openHub() },
  { id: 'ai.scene', label: 'Generate Scene…', category: 'AI', run: () => openHub('scene') },
  { id: 'ai.animation', label: 'Animate Layers with AI…', category: 'AI', run: () => openHub('animation'), enabled: hasComp },
  { id: 'ai.effect', label: 'Create Effect with AI…', category: 'AI', run: () => (detach('effect'), openHub('effect')), enabled: hasComp },
  { id: 'ai.code', label: 'Ask About Code…', category: 'AI', run: () => openHub('code') },
  { id: 'ai.asset', label: 'Generate Images or Sound…', category: 'AI', run: () => openHub('asset') },
  { id: 'ai.video', label: 'Generate Video…', category: 'AI', run: () => openHub('video') },
  { id: 'ai.history', label: 'AI History', category: 'AI', run: () => (layout.show('ai'), useHub.setState({ page: 'history' })) },
  { id: 'ai.style', label: 'AI Style Guide…', category: 'AI', run: () => (layout.show('ai'), useHub.setState({ page: 'style' })) },
  { id: 'ai.settings', label: 'AI Services and Keys…', category: 'AI', run: () => ui.open({ id: 'settings', tab: 'ai' }) },
  ...TEMPLATES.map((t) => ({ id: `template.${t.id}`, label: `New from Template: ${t.title}`, category: 'Composition', run: () => buildTemplate(t.id) })),

  // Plugins
  { id: 'plugins.manage', label: 'Manage Plugins…', category: 'Plugins', run: () => layout.show('plugins') },
  { id: 'plugins.install', label: 'Install Plugin from File…', category: 'Plugins', run: () => installPluginFiles() },

  // Window
  { id: 'window.fullscreen', label: 'Full Screen', category: 'Window', shortcut: 'F11', run: () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}), checked: () => !!document.fullscreenElement },
  { id: 'window.reset', label: 'Reset Workspace Layout', category: 'Window', run: () => layout.reset() },
  ...Object.keys(PANEL_TITLES).map((p) => ({
    id: `window.${p}`,
    label: `Show ${PANEL_TITLES[p]}`,
    category: 'Window',
    run: () => layout.show(p),
  })),

  // Help
  { id: 'help.docs', label: 'Documentation', category: 'Help', shortcut: 'F1', run: () => openDocs() },
  { id: 'help.shortcuts', label: 'Keyboard Shortcuts', category: 'Help', shortcut: 'Mod+/', run: () => ui.open({ id: 'shortcuts' }) },
  { id: 'help.about', label: 'About NEXUS MOTION', category: 'Help', run: () => ui.open({ id: 'settings', tab: 'about' }) },
]);

function announce(what: string, label: string | null) {
  if (label) ui.status(`${what}: ${label}`);
}

function reverse() {
  if (!A.reverseLayers(sel().layers)) ui.toast('There is nothing to reverse: nothing moves in this layer.', 'info');
}

/** Dissolve the selected groups and say what did not survive. */
function ungroup() {
  const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);
  for (const g of A.ungroup()) {
    if (g.controller) ui.toast(`"${g.name}" was animated, so it is now a null object that its layers follow`, 'info');
    if (g.lost.length) ui.toast(`The ${list(g.lost)} of "${g.name}" applied to the group as a whole and ${g.lost.length > 1 || g.lost[0].endsWith('s') ? 'are' : 'is'} gone. Undo brings the group back.`, 'warn');
  }
}

function zoomBy(k: number) {
  const v = useEditor.getState().viewer;
  const cur = v.zoom === 'fit' ? viewMetrics.fitZoom : v.zoom;
  editor.viewer({ zoom: Math.max(0.05, Math.min(16, cur * k)) });
}

function timelineZoom(k: number) {
  const tl = useEditor.getState().timeline;
  const cur = tl.pxPerSec ?? viewMetrics.fitPxPerSec;
  editor.timeline({ pxPerSec: Math.max(4, Math.min(6000, cur * k)) });
}

async function saveSnapshot() {
  const comp = editor.comp();
  const shot = await engineHost.exactFrame();
  if (!comp || !shot) return;
  const blob = await new Promise<Blob | null>((r) => shot.toBlob(r, 'image/png'));
  if (!blob) return;
  const frame = Math.round(editor.time() * comp.fps);
  const where = await platform.saveOutput(blob, `${comp.name}_${String(frame).padStart(4, '0')}.png`, 'image/png');
  if (where) ui.toast(`Saved ${where}`, 'success');
}

function runActiveTab() {
  const tab = useEditor.getState().activeTab;
  if (!tab) return;
  if (tab.startsWith('comp-code:')) {
    window.dispatchEvent(new CustomEvent('nexus:apply-comp-code'));
    return;
  }
  const s = doc.project.scripts.find((x) => x.id === tab);
  if (!s) return;
  if (s.kind === 'scene') void scripts.runScene(s.id);
  else if (s.kind === 'macro') void scripts.runMacro(s.code, { name: s.name, language: s.language, scriptId: s.id });
  else ui.toast('Modules run when a scene script or macro imports them', 'info');
}

/* ------------------------------------------------------------------ plugins */

let ofPlugins: Command[] = [];

/** Everything plugins add can be found like the rest: in menus and the command palette. */
function registerPluginCommands(): void {
  unregister(ofPlugins.map((c) => c.id));
  const generators = generatorRegistry.all() as GeneratorDescriptor[];
  ofPlugins = [
    ...generators.map<Command>((g) => ({ id: `layer.new.${g.type}`, label: g.name, category: 'Layer ▸ New', run: () => insertGenerator(g.type), enabled: hasComp })),
    ...[...allTools('commands'), ...allTools('presets')].map<Command>((t) => ({ id: toolCommand(t), label: toolLabel(t.tool), category: t.manifest.name, run: () => startTool(t), enabled: () => toolReady(t.tool) })),
  ];
  register(ofPlugins);
}
usePlugins.subscribe((s, prev) => s.version !== prev.version && registerPluginCommands());

/* ------------------------------------------------------------------ keyboard */

function normalizeEvent(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.metaKey || e.ctrlKey) parts.push('Mod');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  let key = e.key;
  if (key === ' ') key = 'Space';
  else if (key.length === 1) key = key.toUpperCase();
  // shifted punctuation: use the code so Shift+/ etc. match
  if (e.shiftKey && e.code === 'Slash') key = '/';
  if (e.shiftKey && e.code === 'Semicolon') key = ';';
  if (e.code === 'BracketLeft') key = '[';
  if (e.code === 'BracketRight') key = ']';
  if (e.code === 'Quote') key = "'";
  parts.push(key);
  return parts.join('+');
}

/** Inputs that one does not write in. */
const CONTROLS = new Set(['range', 'checkbox', 'radio', 'color', 'button']);

/** Whether keys are text where the focus is. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !CONTROLS.has(target.type);
  return target instanceof HTMLTextAreaElement || target.isContentEditable || !!target.closest('.monaco-editor');
}

/** Whether a dropdown, slider or checkbox that has the focus is used with this key. */
function worksWith(target: EventTarget | null, combo: string): boolean {
  if (target instanceof HTMLSelectElement) return !combo.startsWith('Mod+');
  return target instanceof HTMLInputElement && CONTROLS.has(target.type) && /^(Shift\+)?(Arrow\w+|Home|End|Page\w+|Space|Enter)$/.test(combo);
}

let shortcutMap: Map<string, string> | null = null;

function buildShortcutMap() {
  shortcutMap = new Map();
  for (const c of registry.values()) {
    for (const keys of [c.shortcut, c.also]) {
      if (!keys || keys.includes(' ')) continue;
      const norm = keys
        .split('+')
        .map((k) => (k.length === 1 ? k.toUpperCase() : k))
        .join('+');
      if (!shortcutMap.has(norm)) shortcutMap.set(norm, c.id);
    }
  }
}

export function installKeyboard(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (!shortcutMap) buildShortcutMap();
    const combo = normalizeEvent(e);
    if (worksWith(e.target, combo)) return;
    // inside text fields only modifier shortcuts (save, undo outside Monaco...) apply
    if (isTyping(e.target)) {
      const inMonaco = !!(e.target as HTMLElement).closest?.('.monaco-editor');
      const allowed = ['Mod+S', 'Mod+Shift+S', 'Mod+Enter', 'Mod+K', 'Mod+Shift+P', 'Mod+O', 'Mod+M', 'Mod+J'];
      if (!allowed.includes(combo) || (inMonaco && combo === 'Mod+K')) return;
    }
    if (useUI.getState().dialogs.length && !['Mod+S'].includes(combo)) return;
    const id = shortcutMap!.get(combo);
    if (!id) return;
    const c = registry.get(id);
    if (!c || (c.enabled && !c.enabled())) {
      if (c) e.preventDefault();
      return;
    }
    e.preventDefault();
    run(id);
  };
  // what was used with the mouse gives the keyboard back, so that Space plays again and does not open a dropdown
  let mouse = false;
  const byMouse = () => (mouse = true);
  const byKey = () => (mouse = false);
  const onChange = ({ target }: Event) => {
    if (mouse && (target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && CONTROLS.has(target.type)))) target.blur();
  };
  window.addEventListener('pointerdown', byMouse, true);
  window.addEventListener('keydown', byKey, true);
  window.addEventListener('change', onChange);
  window.addEventListener('keydown', onKey);
  return () => {
    window.removeEventListener('pointerdown', byMouse, true);
    window.removeEventListener('keydown', byKey, true);
    window.removeEventListener('change', onChange);
    window.removeEventListener('keydown', onKey);
  };
}

/** Arrow keys in the viewer: move the selected layers by pixels, or the 3D object by hundredths. */
export function nudge(dx: number, dy: number): void {
  const comp = editor.comp();
  const ids = sel().layers;
  if (!comp || !ids.length) return;
  const t = editor.time();
  const ev = new CompositionEvaluator(null, comp);
  const part = selectedPart();
  if (part?.kind === 'object') {
    const at = ev.objects(part.layer, t).find((o) => o.id === part.id)?.props.position;
    if (!Array.isArray(at) || part.layer.locked) return;
    const [x, y, z] = at as Vec3;
    A.setProp([part.layer.id], `objects.${part.id}.position`, [roundTo(x + dx / 100), roundTo(y - dy / 100), z], { merge: 'nudge', label: 'Nudge' });
    return;
  }
  A.editLayers('Nudge', ids, { merge: 'nudge' }, (l) => {
    const orig = findLayer(comp, l.id);
    if (!orig || l.locked) return;
    const pos = ev.transform(orig, t).position;
    if (l.separatePosition) {
      setLayerProp(l, 'transform.positionX', pos[0] + dx, t);
      setLayerProp(l, 'transform.positionY', pos[1] + dy, t);
    } else setLayerProp(l, 'transform.position', [pos[0] + dx, pos[1] + dy], t);
  });
}
