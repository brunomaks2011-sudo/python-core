/** Context menus shared by the timeline tracks, layer rows and graph editor. */
import { BLEND_MODES, BEZIER_PRESETS, LABEL_COLORS, SPRING_PRESETS, blendModeLabel, getLayerType, listEasingNames, transformDescendants, type Composition, type Layer, type MatteMode } from '@nexus/core';
import * as A from '../state/actions';
import { doc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui } from '../state/ui';
import { cmd, SEP, type MenuItem } from '../components/Menu';
import { pluginEasings } from '../components/pluginMenus';
import { detach } from '../services/ai/chat';
import { openHub } from '../services/ai/hub';

export function keyMenu(keys: string[]): MenuItem[] {
  const named = listEasingNames().filter((n) => n !== 'linear' && n !== 'hold' && !n.includes('/') && !BEZIER_PRESETS[n] && !SPRING_PRESETS[n]);
  return [
    { title: `${keys.length} keyframe${keys.length > 1 ? 's' : ''}` },
    cmd('key.easyEase'),
    cmd('key.easyEaseIn'),
    cmd('key.easyEaseOut'),
    { label: 'Linear', run: () => A.setKeysEasing(keys, { type: 'linear' }) },
    { label: 'Hold', run: () => A.setKeysEasing(keys, { type: 'hold' }) },
    { label: 'Bezier presets', submenu: Object.keys(BEZIER_PRESETS).map((n) => ({ label: n, run: () => A.setKeysEasing(keys, n) })) },
    { label: 'Easing curves', submenu: named.map((n) => ({ label: n, run: () => A.setKeysEasing(keys, n) })) },
    { label: 'Springs', submenu: Object.keys(SPRING_PRESETS).map((n) => ({ label: n, run: () => A.setKeysEasing(keys, n) })) },
    ...pluginEasings((n) => A.setKeysEasing(keys, n)),
    { label: 'Steps (8)', run: () => A.setKeysEasing(keys, 'steps(8)') },
    SEP,
    { label: 'Copy', shortcut: 'Mod+C', run: () => ui.status(`Copied ${A.copyKeys(keys)} keyframes`) },
    { label: 'Delete', shortcut: 'Delete', run: () => A.deleteKeys(keys) },
  ];
}

export function layerMenu(comp: Composition, layer: Layer): MenuItem[] {
  const ids = useEditor.getState().selection.layers.includes(layer.id) ? useEditor.getState().selection.layers : [layer.id];
  const followers = transformDescendants(comp, layer.id);
  const others = comp.layers.filter((l) => l.id !== layer.id && !followers.has(l.id));
  const idx = comp.layers.findIndex((l) => l.id === layer.id);
  const above = comp.layers[idx - 1];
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
    { label: 'Label Color', submenu: LABEL_COLORS.map((c) => ({ label: c, checked: layer.label === c, run: () => A.setLayerFields(ids, { label: c }) })) },
    SEP,
    cmd('layer.precompose'),
    cmd('layer.group'),
    ...(layer.type === 'group' ? [cmd('layer.ungroup')] : []),
    cmd('layer.split'),
    { label: layer.timeRemap?.enabled ? 'Disable Time Remapping' : 'Enable Time Remapping', run: () => A.toggleTimeRemap(layer.id) },
    { label: layer.separatePosition ? 'Combine Position Dimensions' : 'Separate Position Dimensions', run: () => A.toggleSeparatePosition(layer.id) },
    { label: layer.motionBlur ? 'Disable Motion Blur' : 'Enable Motion Blur', run: () => A.setLayerFields(ids, { motionBlur: !layer.motionBlur }) },
    { label: layer.shy ? 'Unmark Shy' : 'Mark Shy', run: () => A.setLayerFields(ids, { shy: !layer.shy }) },
    SEP,
    { label: 'Add Mask', disabled: !getLayerType(layer.type)?.masks, submenu: [{ label: 'Rectangle', run: () => void A.addMask(layer.id, 'rect') }, { label: 'Ellipse', run: () => void A.addMask(layer.id, 'ellipse') }, { label: 'Star', run: () => void A.addMask(layer.id, 'star') }] },
    ...(layer.type === 'precomp' && layer.source?.compositionId ? [{ label: 'Open Composition', run: () => editor.openComp(layer.source!.compositionId!, { trail: true }) }] : []),
    ...(layer.script
      ? [
          SEP,
          { title: `Generated by ${scriptName ?? 'script'}` },
          { label: 'Show Script', run: () => editor.openTab(layer.script!.scriptId) },
          { label: 'Reset Visual Edits', run: () => resetOverrides(layer.id) },
          { label: 'Detach from Script', run: () => A.detachFromScript(ids) },
        ]
      : []),
  ];
}

function resetOverrides(layerId: string) {
  doc.apply('Reset visual edits', (p) => {
    const l = p.compositions.flatMap((c) => c.layers).find((x) => x.id === layerId);
    if (l?.script) l.script.overrides = [];
  });
  const scriptId = doc.project.compositions.flatMap((c) => c.layers).find((x) => x.id === layerId)?.script?.scriptId;
  if (scriptId) void import('../services/scripts').then(({ scripts }) => scripts.runScene(scriptId));
}

