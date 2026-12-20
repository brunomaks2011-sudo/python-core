/** Icon lookup for descriptor icon names (layer types, effect categories, object kinds). */
import {
  AudioLines,
  Box,
  Circle,
  Code2,
  Crosshair,
  Film,
  FolderOpen,
  Image,
  Layers,
  Lightbulb,
  Music,
  Shapes,
  Sparkle,
  Sparkles,
  Square,
  SlidersHorizontal,
  Type,
  Video,
  Wand2,
  type LucideIcon,
} from 'lucide-react';
import type { AssetKind, LayerType } from '@nexus/core';

export const LAYER_ICONS: Record<LayerType, LucideIcon> = {
  shape: Shapes,
  text: Type,
  solid: Square,
  image: Image,
  video: Film,
  audio: AudioLines,
  null: Crosshair,
  group: FolderOpen,
  precomp: Layers,
  adjustment: SlidersHorizontal,
  shader: Sparkles,
  particles: Sparkle,
  scene3d: Box,
  camera: Video,
};

export const ASSET_ICONS: Record<AssetKind, LucideIcon> = {
  image: Image,
  video: Film,
  audio: Music,
  model: Box,
  font: Type,
  other: Circle,
};

export const OBJECT_ICON = (kind: string): LucideIcon => (kind.includes('Light') ? Lightbulb : kind === 'model' ? Box : kind === 'text3d' ? Type : kind === 'particles3d' ? Sparkle : Box);

export { Code2 as ScriptIcon, Wand2 as MacroIcon };
