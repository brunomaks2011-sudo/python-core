/** Menu entries for what plugins add, next to the built-in ones. */
import { generatorRegistry, type GeneratorDescriptor } from '@nexus/core';
import { pluginType } from '@nexus/scripting';
import { usePlugins } from '../services/plugins';
import { toolCommand } from '../services/pluginTools';
import { cmd, SEP, type MenuItem } from './Menu';

const LAYERS = ['text', 'solid', 'shape.Rectangle', 'shape.Ellipse', 'shape.Star', 'shape.Polygon', '', 'null', 'adjustment', 'camera', 'group', '', 'particles', 'shader', 'scene3d', 'text3d'];

/** Every kind of layer there is, also those that plugins make. */
export function newLayerMenu(): MenuItem[] {
  const generators = generatorRegistry.all() as GeneratorDescriptor[];
  return [...LAYERS.map((l) => (l ? cmd(`layer.new.${l}`) : SEP)), ...(generators.length ? [SEP, ...generators.map((g) => cmd(`layer.new.${g.type}`))] : [])];
}

/** One submenu for each plugin that has something to run. */
export function pluginMenus(): MenuItem[] {
  return usePlugins.getState().active.flatMap(({ manifest: m }) => {
    const parts: MenuItem[][] = [
      m.commands.map((c) => cmd(toolCommand({ plugin: m.id, kind: 'commands', key: c.key }))),
      m.generators.map((g) => cmd(`layer.new.${pluginType(m.id, g.key)}`, `New ${g.name}`)),
      m.presets.map((c) => cmd(toolCommand({ plugin: m.id, kind: 'presets', key: c.key }))),
    ].filter((p) => p.length);
    return parts.length ? [{ label: m.name, submenu: parts.flatMap((p, i) => (i ? [SEP, ...p] : p)) }] : [];
  });
}

/** Easings of plugins, by the names their authors gave them. */
export function pluginEasings(pick: (easing: string) => void): MenuItem[] {
  return usePlugins
    .getState()
    .active.filter((p) => p.manifest.easings.length)
    .map(({ manifest: m }) => ({ label: m.name, submenu: m.easings.map((e) => ({ label: e.name, run: () => pick(pluginType(m.id, e.key)) })) }));
}
