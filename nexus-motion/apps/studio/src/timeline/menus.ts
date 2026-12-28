/** Context menus shared by the timeline tracks, layer rows and graph editor. */
import {
  BLEND_MODES,
  BEZIER_PRESETS,
  LABEL_COLORS,
  SPRING_PRESETS,
  blendModeLabel,
  compositionIn,
  getLayerType,
  getProp,
  getPropDescriptor,
  isAnimatableDescriptor,
  isAnimated,
  layerCanSound,
  listEasingNames,
  propReference,
  transformDescendants,
  type Composition,
  type Layer,
  type MatteMode,
} from '@nexus/core';
import * as A from '../state/actions';
import { doc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui } from '../state/ui';
import { cmd, SEP, type MenuItem } from '../components/Menu';
import { pluginEasings } from '../components/pluginMenus';
import { detach } from '../services/ai/chat';
import { openHub } from '../services/ai/hub';
import { expressionTab, showLine } from '../services/codeTabs';
import { scripts } from '../services/scripts';
import { counted } from '../services/format';

export function keyMenu(keys: string[]): MenuItem[] {
  const named = listEasingNames().filter((n) => n !== 'linear' && n !== 'hold' && !n.includes('/') && !BEZIER_PRESETS[n] && !SPRING_PRESETS[n]);
  return [
    { title: `${keys.length} keyframe${keys.length > 1 ? 's' : ''}` },
    cmd('key.easyEase'),
    cmd('key.easyEaseIn'),
    cmd('key.easyEaseOut'),
    { label: 'Linear', run: () => A.setKeysEasing(keys, { type: 'linear' }) },
    { label: 'Hold', run: () => A.setKeysEasing(keys, { type: 'hold' }) },
    ...(keys.length > 1 ? [cmd('key.reverse')] : []),
    { label: 'Bezier presets', submenu: Object.keys(BEZIER_PRESETS).map((n) => ({ label: n, run: () => A.setKeysEasing(keys, n) })) },
    { label: 'Easing curves', submenu: named.map((n) => ({ label: n, run: () => A.setKeysEasing(keys, n) })) },
    { label: 'Springs', submenu: Object.keys(SPRING_PRESETS).map((n) => ({ label: n, run: () => A.setKeysEasing(keys, n) })) },
    ...pluginEasings((n) => A.setKeysEasing(keys, n)),
    { label: 'Steps (8)', run: () => A.setKeysEasing(keys, 'steps(8)') },
    ...(keys.some((k) => A.parseKeyId(k).path.startsWith('transform.position')) ? [SEP, cmd('key.smoothPath'), cmd('key.straightPath'), cmd('key.evenSpeed')] : []),
    SEP,
    { label: 'Copy', shortcut: 'Mod+C', run: () => ui.status(`Copied ${counted(A.copyKeys(keys), 'keyframe')}`) },
    { label: 'Delete', shortcut: 'Delete', run: () => A.deleteKeys(keys) },
  ];
}

/** For the name of a property, in the timeline and in the Properties panel. `ids`: every layer that is edited with it. */
export function propMenu(comp: Composition, layer: Layer, path: string, ids = [layer.id]): MenuItem[] {
  const d = getPropDescriptor(layer, path);
  const prop = getProp(layer, path);
  if (!d || !prop) return [];
  const code = !!prop.expression?.trim();
  const reference = propReference(comp, layer, path);
  const same = comp.layers.filter((l) => l.id !== layer.id && getProp(l, path) && getPropDescriptor(l, path)?.type === d.type);
  const express = (text: string | null, label: string) => A.setExpression(layer.id, path, text, { label });
  return [
    { title: d.label },
    ...(isAnimatableDescriptor(d)
      ? [
          { label: 'Add Keyframe', run: () => A.addKeyframeAtPlayhead(layer.id, path) },
          { label: 'Select Keyframes', disabled: !isAnimated(prop), run: () => editor.select({ layers: [layer.id], props: [`${layer.id}|${path}`], keys: (prop.keyframes ?? []).map((k) => A.keyId(layer.id, path, k.id)) }) },
          { label: 'Remove Animation', disabled: !isAnimated(prop), run: () => A.toggleStopwatch(layer.id, path) },
          SEP,
          { label: code ? 'Edit Expression' : 'Add Expression', run: () => showLine(expressionTab(layer.id, path), 1) },
          ...(code
            ? [
                { label: prop.expressionEnabled === false ? 'Enable Expression' : 'Disable Expression', run: () => A.toggleExpressionEnabled(layer.id, path) },
                { label: 'Remove Expression', run: () => express(null, 'Remove expression') },
              ]
            : []),
          { label: 'Same as Layer', disabled: !same.length, submenu: same.map((l) => ({ label: l.name, run: () => express(propReference(comp, l, path), `Same ${d.label} as ${l.name}`) })) },
        ]
      : []),
    ...(reference ? [{ label: 'Copy for Expressions', run: () => void navigator.clipboard.writeText(reference).then(() => ui.status(`Copied ${reference}`)) }] : []),
    SEP,
    ...(d.type !== 'path' && d.type !== 'code' && d.type !== 'asset' && path !== 'timeRemap' ? [{ label: 'Reset', run: () => A.resetProp(ids, path) }] : []),
    ...(layer.script?.overrides.includes(path) ? [{ label: 'Back to the Script', run: () => scripts.resetEdits(ids, path) }] : []),
  ];
}

export function layerMenu(comp: Composition, layer: Layer): MenuItem[] {
  const ids = useEditor.getState().selection.layers.includes(layer.id) ? useEditor.getState().selection.layers : [layer.id];
  const followers = transformDescendants(comp, layer.id);
  const others = comp.layers.filter((l) => l.id !== layer.id && !followers.has(l.id));
  const idx = comp.layers.findIndex((l) => l.id === layer.id);
  const above = comp.layers[idx - 1];
  const inside = compositionIn(doc.project, layer);
  const scriptName = layer.script ? doc.project.scripts.find((s) => s.id === layer.script!.scriptId)?.name : null;
  return [
    { title: layer.name },
    { label: 'Rename…', run: () => void ui.prompt('Rename layer', 'Name', layer.name).then((n) => n && A.renameLayer(layer.id, n)) },
    cmd('edit.duplicate'),
    cmd('edit.delete'),
    SEP,
    { label: 'Animate with AI…', run: () => (editor.selectLayers(ids), openHub('animation')) },
    { label: 'Create Effect with AI…', run: () => (editor.selectLayers(ids), detach('effect'), openHub('effect')) },
    SEP,
    {
      label: 'Blending Mode',
      submenu: BLEND_MODES.map((m) => ({ label: blendModeLabel(m), checked: layer.blendMode === m, run: () => A.setLayerFields(ids, { blendMode: m }) })),
    },
    {
      label: 'Track Matte',
      submenu: [
        { label: 'None', checked: !layer.matte, run: () => A.setMatte(layer.id, null) },
        ...(above
          ? (['alpha', 'alphaInverted', 'luma', 'lumaInverted'] as MatteMode[]).map((m) => ({
              label: `${m.replace('Inverted', ' Inverted').replace(/^./, (c) => c.toUpperCase())} Matte "${above.name}"`,
              checked: layer.matte?.layerId === above.id && layer.matte.mode === m,
              run: () => A.setMatteFromAbove(layer.id, m),
            }))
          : [{ label: 'Needs a layer above', disabled: true }]),
      ],
    },
    {
      label: 'Parent',
      submenu: [{ label: 'None', checked: !layer.parentId, run: () => A.setParent(ids, null) }, ...others.map((o) => ({ label: o.name, checked: layer.parentId === o.id, run: () => A.setParent(ids, o.id) }))],
    },
    { label: 'Label Color', submenu: Object.entries(LABEL_COLORS).map(([label, color]) => ({ label, color, checked: layer.label === color, run: () => A.setLayerFields(ids, { label: color }, 'Label color') })) },
    SEP,
    cmd('layer.precompose'),
    cmd('layer.plane3d'),
    cmd('layer.group'),
    ...(layer.type === 'group' ? [cmd('layer.ungroup')] : []),
    cmd('layer.split'),
    ...(A.withOwnTime([layer.id]).length ? [{ label: layer.timeRemap?.enabled ? 'Disable Time Remapping' : 'Enable Time Remapping', shortcut: 'Mod+Alt+T', run: () => A.toggleTimeRemap(ids) }, { label: 'Freeze Frame at Playhead', run: () => A.freezeLayers(ids) }] : []),
    cmd('layer.reverse'),
    { label: layer.separatePosition ? 'Combine Position Dimensions' : 'Separate Position Dimensions', run: () => A.toggleSeparatePosition(layer.id) },
    { label: layer.orient ? 'Stop Orienting to Path' : 'Orient to Path', run: () => A.toggleOrient(ids) },
    { label: layer.motionBlur ? 'Disable Motion Blur' : 'Enable Motion Blur', run: () => A.setLayerFields(ids, { motionBlur: !layer.motionBlur }) },
    ...(layerCanSound(layer) ? [{ label: layer.muted ? 'Unmute' : 'Mute', run: () => A.setLayerFields(ids, { muted: !layer.muted }, 'Toggle mute') }] : []),
    { label: layer.shy ? 'Unmark Shy' : 'Mark Shy', run: () => A.setLayerFields(ids, { shy: !layer.shy }) },
    SEP,
    { label: 'Add Mask', disabled: !getLayerType(layer.type)?.masks, submenu: [{ label: 'Rectangle', run: () => void A.addMask(layer.id, 'rect') }, { label: 'Ellipse', run: () => void A.addMask(layer.id, 'ellipse') }, { label: 'Star', run: () => void A.addMask(layer.id, 'star') }] },
    ...(inside ? [{ label: 'Open Composition', run: () => editor.openComp(inside.id, { trail: true }) }] : []),
    ...(layer.script
      ? [
          SEP,
          { title: `Generated by ${scriptName ?? 'script'}` },
          { label: 'Show Script', run: () => editor.openTab(layer.script!.scriptId) },
          { label: 'Reset Visual Edits', disabled: !layer.script.overrides.length, run: () => scripts.resetEdits(ids) },
          { label: 'Detach from Script', run: () => A.detachFromScript(ids) },
        ]
      : []),
  ];
}
