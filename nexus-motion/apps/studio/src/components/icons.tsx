/** Icon lookup for descriptor icon names (layer types, effect categories, object kinds). */
import {
  AudioLines,
  Box,
  Circle,
  Code2,
  Cone,
  Crosshair,
  Cylinder,
  Film,
  Flashlight,
  FolderOpen,
  Hexagon,
  Image,
  Layers,
  Lightbulb,
  Music,
  Pill,
  Puzzle,
  Shapes,
  Sparkle,
  Sparkles,
  Square,
  SlidersHorizontal,
  Sun,
  Torus,
  Type,
  Video,
  Wand2,
  type LucideIcon,
} from 'lucide-react';
import type { AssetKind, LayerType, Object3DKind, ScriptKind } from '@nexus/core';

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

export const OBJECT_ICONS: Record<Object3DKind, LucideIcon> = {
  box: Box,
  sphere: Circle,
  plane: Square,
  cylinder: Cylinder,
  cone: Cone,
  torus: Torus,
  torusKnot: Torus,
  icosahedron: Hexagon,
  capsule: Pill,
  text3d: Type,
  model: Shapes,
  particles3d: Sparkle,
  group: FolderOpen,
  pointLight: Lightbulb,
  directionalLight: Sun,
  spotLight: Flashlight,
};

export const SCRIPT_ICONS: Record<ScriptKind, LucideIcon> = { scene: Code2, module: Code2, macro: Wand2, plugin: Puzzle };
