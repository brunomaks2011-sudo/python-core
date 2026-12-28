/**
 * 3D scene layer: syncs the layer's Object3D list into a Three.js scene, renders it with the
 * shared ThreeHost and exposes the result as a Pixi texture so 3D composites with 2D layers,
 * effects, masks and blend modes like any other layer.
 */
import { ImageSource, Sprite, Texture } from 'pixi.js';
import type * as THREE_NS from 'three';
import type { Font } from 'three/addons/loaders/FontLoader.js';
import { degToRad, hash01, parseColor, type EvaluatedObject3D, type PropValue, type Vec2 } from '@nexus/core';
import type { NestedCompFactory } from '../layers/pictures';
import type { ContentFrame, LayerContent, Rect } from '../layers/types';
import { Surfaces } from './Surfaces';
import { SceneView, placeOf, type SceneTools } from './SceneView';
import { ThreeHost } from './ThreeHost';

const num = (v: PropValue | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const v3 = (v: PropValue | undefined, d: [number, number, number]): [number, number, number] => (Array.isArray(v) && v.length >= 3 ? [Number(v[0]), Number(v[1]), Number(v[2])] : d);
const v2 = (v: PropValue | undefined, d: Vec2): Vec2 => (Array.isArray(v) && typeof v[0] === 'number' ? [Number(v[0]), Number(v[1])] : d);

/** The file or composition on an object, if any. */
const pictureOf = (o: EvaluatedObject3D): string => (typeof o.props.map === 'string' ? o.props.map : '');

let hostPromise: Promise<ThreeHost> | null = null;
let host: ThreeHost | null = null;
export function getThreeHost(): Promise<ThreeHost> {
  hostPromise ??= ThreeHost.load().then((h) => (host = h));
  return hostPromise;
}

/** Objects that look alike use the same geometry and material: scripts like to make hundreds of them. */
class Shared<T extends { dispose(): void }> {
  private readonly all = new Map<string, { item: T; users: number }>();

  take(key: string, make: () => T): T {
    let s = this.all.get(key);
    if (!s) this.all.set(key, (s = { item: make(), users: 0 }));
    s.users++;
    return s.item;
  }

  release(key: string): void {
    const s = this.all.get(key);
    if (!s || --s.users > 0) return;
    s.item.dispose();
    this.all.delete(key);
  }
}

/** Shadows of the same quality from every light. */
function withShadows<L extends THREE_NS.PointLight | THREE_NS.DirectionalLight | THREE_NS.SpotLight>(light: L): L {
  const { shadow } = light;
  // a point light needs six of them
  const side = 'isPointLight' in light ? 1024 : 2048;
  shadow.mapSize.set(side, side);
  // a surface would cast stripes of shadow on itself
  shadow.normalBias = 0.02;
  if ('isDirectionalLight' in light) Object.assign(shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 0.5, far: 50 });
  return light;
}

/** How far around a shape the middle of a picture is moved, so that it is in front. */
const FRONT: Record<string, number> = { sphere: 0.25, capsule: 0.25, cylinder: 0.5, cone: 0.5, icosahedron: -0.25 };

/** Where a picture lies on a shape. */
function layPicture(kind: string, g: THREE_NS.BufferGeometry): void {
  const { position, normal, uv } = g.attributes as Record<string, THREE_NS.BufferAttribute>;
  if (kind === 'text3d') {
    // one picture across the whole text. Its colors go on along the sides
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    const [w, h] = [max.x - min.x || 1, max.y - min.y || 1];
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (position.getX(i) - min.x) / w, (position.getY(i) - min.y) / h);
    return;
  }
  const turn = FRONT[kind];
  if (!turn) return;
  const ends = kind === 'cylinder' || kind === 'cone';
  const across: Record<number, number> = {};
  const side = (i: number) => (ends && Math.abs(normal.getY(i)) > 0.999 ? Math.sign(normal.getY(i)) : 0);
  for (let i = 0; i < uv.count; i++) if (side(i)) across[side(i)] = Math.max(across[side(i)] ?? 0, 2 * Math.hypot(position.getX(i), position.getZ(i)));
  for (let i = 0; i < uv.count; i++) {
    const s = side(i);
    // upright when the end is turned to the front, like the face of a coin
    if (s) uv.setXY(i, 0.5 + position.getX(i) / (across[s] || 1), 0.5 - (s * position.getZ(i)) / (across[s] || 1));
    else uv.setX(i, uv.getX(i) + turn);
  }
}

interface Entry {
  kind: string;
  object: THREE_NS.Object3D;
  /** What its geometry was made from; for meshes also the key among the shared ones. */
  geoKey: string;
  matKey: string;
  mixer?: THREE_NS.AnimationMixer;
  modelAsset?: string;
  /** Exact renders wait for a model that is still loading. */
  loading?: Promise<unknown> | null;
}

export class Scene3DContent implements LayerContent {
  readonly view = new Sprite(Texture.EMPTY);
  private texture: Texture | null = null;
  private scene: THREE_NS.Scene | null = null;
  private camera: THREE_NS.PerspectiveCamera | null = null;
  private ambient: THREE_NS.AmbientLight | null = null;
  private entries = new Map<string, Entry>();
  private readonly geometries = new Shared<THREE_NS.BufferGeometry>();
  private readonly materials = new Shared<THREE_NS.Material>();
  /** Pictures on the objects. */
  private readonly surfaces: Surfaces;
  private size: Vec2 = [1920, 1080];
  private presetLights: THREE_NS.Object3D[] = [];
  private preset = '';
  /** Everything that the picture was made from. */
  private drawn = '';
  /** Whether there is something behind the objects. */
  private filled = false;
  /** Of the graphics driver, when the objects were made. */
  private restarts = 0;
  private models = new Map<string, Promise<{ scene: THREE_NS.Object3D; animations: THREE_NS.AnimationClip[] }>>();

  constructor(factory: NestedCompFactory) {
    this.surfaces = new Surfaces(factory);
    this.view.anchor.set(0.5);
  }

  resize(frame: ContentFrame): void {
    this.size = v2(frame.props.size, [frame.comp.width, frame.comp.height]);
  }

  update(frame: ContentFrame): void {
    this.resize(frame);
    if (!host || host.lost) {
      const ready = host ? host.back() : getThreeHost();
      frame.services.waitFor(ready.then(() => frame.services.invalidate()));
      return;
    }
    const H = host;
    const T = H.T;
    if (this.restarts !== H.restarts) {
      this.restarts = H.restarts;
      this.forget();
    }
    if (!this.scene) {
      this.scene = new T.Scene();
      this.camera = new T.PerspectiveCamera(45, 16 / 9, 0.05, 2000);
      this.ambient = new T.AmbientLight(0xffffff, 0.35);
      this.scene.add(this.ambient);
    }
    const scene = this.scene;
    const camera = this.camera!;
    const p = frame.props;
    const t = frame.sourceTime;

    // environment & lights preset
    const preset = String(p.environment ?? 'studio');
    if (preset !== this.preset) {
      this.preset = preset;
      this.dropPresetLights();
      scene.environment = H.environment(preset);
      const addDir = (color: string, intensity: number, pos: [number, number, number]) => {
        const d = new T.DirectionalLight(color, intensity);
        d.position.set(...pos);
        d.castShadow = true;
        withShadows(d);
        scene.add(d);
        this.presetLights.push(d);
      };
      if (preset === 'studio') addDir('#ffffff', 1.6, [4, 6, 5]);
      else if (preset === 'sunset') addDir('#ffb080', 2.2, [-6, 3, 4]);
      else if (preset === 'night') addDir('#8fb0ff', 0.8, [3, 8, 2]);
      else if (preset === 'neon') {
        for (const [c, x] of [['#ff2fd0', -4], ['#00e5ff', 4]] as const) {
          const l = new T.PointLight(c, 40, 30);
          l.position.set(x, 2, 3);
          scene.add(l);
          this.presetLights.push(l);
        }
      }
    }
    this.ambient!.color.set(String(p.ambientColor ?? '#ffffff'));
    this.ambient!.intensity = num(p.ambientIntensity, 0.35);
    if (p.fog === true) {
      const fog = (scene.fog as THREE_NS.FogExp2 | null) ?? new T.FogExp2(0x000000, 0.05);
      fog.color.set(String(p.fogColor ?? '#0b0d12'));
      fog.density = num(p.fogDensity, 0.05);
      scene.fog = fog;
    } else scene.fog = null;

    // camera
    const cp = v3(p.cameraPosition, [0, 1.2, 7]);
    const target = v3(p.cameraTarget, [0, 0, 0]);
    if (p.orbit === true) {
      const a = degToRad(num(p.orbitSpeed, 20) * t);
      const dx = cp[0] - target[0];
      const dz = cp[2] - target[2];
      cp[0] = target[0] + dx * Math.cos(a) - dz * Math.sin(a);
      cp[2] = target[2] + dx * Math.sin(a) + dz * Math.cos(a);
    }
    camera.position.set(...cp);
    camera.up.set(0, 1, 0);
    camera.lookAt(...target);
    camera.rotateZ(degToRad(num(p.cameraRoll, 0)));
    camera.fov = num(p.fov, 45);
    camera.aspect = this.size[0] / Math.max(1, this.size[1]);
    camera.updateProjectionMatrix();

    // objects
    const objects = frame.evaluator.objects(frame.layer, frame.compTime);
    this.surfaces.update(new Set(objects.filter((o) => o.visible).map(pictureOf).filter(Boolean)), t, frame, T);
    const seen = new Set<string>();
    for (const o of objects) {
      seen.add(o.id);
      this.syncObject(o, t, frame);
    }
    for (const [id, e] of this.entries) {
      if (seen.has(id)) continue;
      this.remove(id, e);
      for (const what of ['', ':map']) frame.services.diagnose(`layer:${frame.layer.id}:${id}${what}`, null);
    }
    // hierarchy. All that go elsewhere let go first, because two objects can change places
    const places = objects.map((o) => ({ object: this.entries.get(o.id)!.object, parent: (o.parentId && this.entries.get(o.parentId)?.object) || scene }));
    for (const { object, parent } of places) if (object.parent !== parent) scene.add(object);
    for (const { object, parent } of places) {
      if (object.parent === parent) continue;
      // objects that follow each other in a circle would hang in the air: one of them stays in the scene
      let up: THREE_NS.Object3D | null = parent;
      while (up && up !== object) up = up.parent;
      if (!up) parent.add(object);
    }

    // render
    const r = H.renderer;
    const shadows = p.shadows !== false;
    r.shadowMap.enabled = shadows;
    const tm = String(p.toneMapping ?? 'aces');
    r.toneMapping = tm === 'agx' ? T.AgXToneMapping : tm === 'neutral' ? T.NeutralToneMapping : tm === 'none' ? T.NoToneMapping : T.ACESFilmicToneMapping;
    r.toneMappingExposure = num(p.exposure, 1);
    const res = Math.min(frame.services.exporting ? 2 : 1.5, Math.max(0.1, frame.viewScale * Math.min(2, frame.worldScale)));
    let w = Math.max(2, Math.round(this.size[0] * res));
    let h = Math.max(2, Math.round(this.size[1] * res));
    const maxDim = 4096;
    if (w > maxDim || h > maxDim) {
      const k = maxDim / Math.max(w, h);
      w = Math.round(w * k);
      h = Math.round(h * k);
    }
    // a scene in which nothing moves is drawn once
    const moving = p.orbit === true || objects.some((o) => o.kind === 'particles3d' || o.kind === 'model' || v3(o.props.spin, [0, 0, 0]).some((n) => n !== 0));
    const parts = objects.map((o) => {
      const e = this.entries.get(o.id)!;
      return [o.visible, o.parentId, o.props, e.geoKey, e.matKey, e.object.children.length];
    });
    const drawn = JSON.stringify([w, h, moving ? t : null, p, parts, this.surfaces.version]);
    if (drawn === this.drawn) return;
    this.drawn = '';
    const background = parseColor(String(p.background ?? '#00000000'));
    this.filled = background[3] > 0;
    const out = H.render(scene, camera, w, h, {
      background,
      bloomStrength: num(p.bloomStrength, 0),
      bloomRadius: num(p.bloomRadius, 0.4),
      bloomThreshold: num(p.bloomThreshold, 0.75),
      dof: p.dof === true,
      dofFocus: num(p.dofFocus, 7),
      dofAperture: num(p.dofAperture, 0.004),
    });
    this.keep(out, frame);
    this.view.scale.set(this.size[0] / w, this.size[1] / h);
    this.drawn = drawn;
  }

  /**
   * All 3D layers are drawn on the same canvas, so the picture is copied right away, from one
   * graphics context to the other. The page does not have to wait until it is finished.
   */
  private keep(picture: HTMLCanvasElement, frame: ContentFrame): void {
    const { width, height } = picture;
    const old = this.texture?.source;
    if (old?.pixelWidth === width && old.pixelHeight === height) return old.update();
    this.texture?.destroy(true);
    const source = new ImageSource({ resource: picture as unknown as ImageBitmap, width, height });
    source.autoGarbageCollect = false; // it cannot be copied again later
    this.texture = new Texture({ source });
    this.view.texture = this.texture;
    frame.services.renderer.texture.initSource(source);
  }

  private material(o: EvaluatedObject3D): THREE_NS.Material {
    const T = host!.T;
    const p = o.props;
    const kind = String(p.material ?? 'standard');
    const color = new T.Color(String(p.color ?? '#00E5FF'));
    const opacity = num(p.opacity, 1);
    const surface = this.surfaces.get(pictureOf(o));
    const map = surface?.texture(o.kind in FRONT) ?? null;
    const open = !!surface?.open;
    const common = {
      transparent: opacity < 1 || open,
      opacity,
      wireframe: p.wireframe === true,
      // nothing at all is drawn where a picture is transparent, so that it does not hide what is behind it
      alphaTest: open ? 0.004 : 0,
      side: open || o.kind === 'plane' ? T.DoubleSide : T.FrontSide,
      // with the side turned to the light too, or light gets in where an object stands on another one
      shadowSide: T.DoubleSide,
    };
    const lit = {
      ...common,
      color,
      map,
      // a picture that gives off light does so in its own colors
      emissive: new T.Color(String(p.emissive ?? '#000000')),
      emissiveMap: map,
      emissiveIntensity: num(p.emissiveIntensity, 1),
    };
    const solid = { ...lit, metalness: num(p.metalness, 0.2), roughness: num(p.roughness, 0.35), flatShading: p.flatShading === true };
    switch (kind) {
      case 'basic':
        return new T.MeshBasicMaterial({ ...common, color, map });
      case 'normal':
        return new T.MeshNormalMaterial({ ...common, flatShading: p.flatShading === true });
      case 'toon':
        return new T.MeshToonMaterial(lit);
      case 'physical':
        return new T.MeshPhysicalMaterial({ ...solid, transmission: num(p.transmission, 0), thickness: 1, clearcoat: 1, clearcoatRoughness: 0.1 });
      default:
        return new T.MeshStandardMaterial(solid);
    }
  }

  private geometry(o: EvaluatedObject3D, font: Font | null): THREE_NS.BufferGeometry | null {
    const T = host!.T;
    const A = host!.addons;
    const p = o.props;
    switch (o.kind) {
      case 'box': {
        const s = v3(p.size, [1.6, 1.6, 1.6]);
        const bevel = Math.min(num(p.bevel, 0.08), Math.min(...s) / 2 - 1e-3);
        return bevel > 0.001 ? new A.RoundedBoxGeometry(s[0], s[1], s[2], 4, bevel) : new T.BoxGeometry(s[0], s[1], s[2]);
      }
      case 'sphere': {
        const seg = Math.max(3, Math.round(num(p.segments, 48)));
        return new T.SphereGeometry(num(p.radius, 1), seg, Math.max(2, Math.round(seg / 2)));
      }
      case 'plane': {
        const s = v2(p.size, [4, 4]);
        return new T.PlaneGeometry(s[0], s[1]);
      }
      case 'cylinder':
        return new T.CylinderGeometry(num(p.radiusTop, 0.8), num(p.radiusBottom, 0.8), num(p.height, 2), 48);
      case 'cone':
        return new T.ConeGeometry(num(p.radius, 1), num(p.height, 2), 48);
      case 'torus':
        return new T.TorusGeometry(num(p.radius, 1.1), num(p.tube, 0.38), 32, 96);
      case 'torusKnot':
        return new T.TorusKnotGeometry(num(p.radius, 1), num(p.tube, 0.3), 220, 32, Math.round(num(p.p, 2)) || 1, Math.round(num(p.q, 3)));
      case 'icosahedron':
        return new T.IcosahedronGeometry(num(p.radius, 1.2), Math.round(num(p.detail, 0)));
      case 'capsule':
        return new T.CapsuleGeometry(num(p.radius, 0.6), num(p.length, 1.4), 8, 24);
      case 'text3d': {
        if (!font) return null;
        const g = new A.TextGeometry(String(p.text ?? 'NEXUS'), {
          font,
          size: num(p.size, 1),
          depth: num(p.depth, 0.25),
          curveSegments: 8,
          bevelEnabled: p.bevel !== false,
          bevelThickness: num(p.size, 1) * 0.03,
          bevelSize: num(p.size, 1) * 0.02,
          bevelSegments: 3,
        });
        g.computeBoundingBox();
        const bb = g.boundingBox!;
        const align = String(p.align ?? 'center');
        const dx = align === 'left' ? -bb.min.x : align === 'right' ? -bb.max.x : -(bb.min.x + bb.max.x) / 2;
        g.translate(dx, -(bb.min.y + bb.max.y) / 2, -(bb.min.z + bb.max.z) / 2);
        return g;
      }
      default:
        return null;
    }
  }

  private syncObject(o: EvaluatedObject3D, t: number, frame: ContentFrame) {
    const T = host!.T;
    const p = o.props;
    let e = this.entries.get(o.id);
    if (!e || e.kind !== o.kind) {
      if (e) this.remove(o.id, e);
      e = { kind: o.kind, object: this.createObject(o), geoKey: '', matKey: '' };
      this.entries.set(o.id, e);
    }
    const obj = e.object;
    obj.visible = o.visible;
    obj.name = o.name;
    const pos = v3(p.position, [0, 0, 0]);
    obj.position.set(...pos);
    const isLight = o.kind === 'pointLight' || o.kind === 'directionalLight' || o.kind === 'spotLight';
    if (!isLight) {
      const rot = v3(p.rotation, [0, 0, 0]);
      const spin = v3(p.spin, [0, 0, 0]);
      obj.rotation.set(degToRad(rot[0] + spin[0] * t), degToRad(rot[1] + spin[1] * t), degToRad(rot[2] + spin[2] * t));
      obj.scale.set(...v3(p.scale, [1, 1, 1]));
    }
    if (isLight) {
      const light = obj as THREE_NS.PointLight | THREE_NS.DirectionalLight | THREE_NS.SpotLight;
      light.color.set(String(p.color ?? '#ffffff'));
      light.intensity = num(p.intensity, 3);
      light.castShadow = p.castShadow !== false;
      if (o.kind === 'pointLight') (light as THREE_NS.PointLight).distance = num(p.distance, 0);
      if (o.kind === 'spotLight') {
        const s = light as THREE_NS.SpotLight;
        s.angle = degToRad(num(p.angle, 30));
        s.penumbra = num(p.penumbra, 0.4);
      }
      if (o.kind !== 'pointLight') {
        const tg = (light as THREE_NS.DirectionalLight).target;
        tg.position.set(...v3(p.target, [0, 0, 0]));
        if (!tg.parent) this.scene!.add(tg);
      }
      return;
    }
    if (o.kind === 'group') return;
    if (o.kind === 'particles3d') {
      this.syncPoints(e, o, t);
      return;
    }
    if (o.kind === 'model') {
      this.syncModel(e, o, t, frame);
      return;
    }
    const mesh = obj as THREE_NS.Mesh;
    const face = o.kind === 'text3d' ? host!.addons.fonts.get(String(p.font || 'Inter'), String(p.text ?? ''), frame.services.assets) : null;
    if (face) frame.services.diagnose(`layer:${frame.layer.id}:${o.id}`, face.error ?? null);
    const geoKey = JSON.stringify([o.kind, p.size, p.bevel, p.radius, p.segments, p.radiusTop, p.radiusBottom, p.height, p.tube, p.p, p.q, p.detail, p.length, p.text, p.depth, p.align, p.font, face?.version]);
    if (geoKey !== e.geoKey) {
      mesh.geometry = this.geometries.take(geoKey, () => {
        const g = this.geometry(o, face?.font ?? null) ?? new T.BoxGeometry(1, 1, 1);
        layPicture(o.kind, g);
        return g;
      });
      this.geometries.release(e.geoKey);
      e.geoKey = geoKey;
    }
    const id = pictureOf(o);
    const surface = this.surfaces.get(id);
    const problem = o.visible ? this.surfaces.problem(id, frame) : null;
    frame.services.diagnose(`layer:${frame.layer.id}:${o.id}:map`, problem && `The texture of ${o.name} cannot be shown: ${problem}`);
    const matKey = JSON.stringify([p.material, p.color, p.metalness, p.roughness, p.emissive, p.emissiveIntensity, p.opacity, p.transmission, p.wireframe, p.flatShading, surface && [id, surface.open, o.kind in FRONT], o.kind === 'plane']);
    if (matKey !== e.matKey) {
      mesh.material = this.materials.take(matKey, () => this.material(o));
      this.materials.release(e.matKey);
      e.matKey = matKey;
    }
    mesh.castShadow = p.castShadow !== false;
    mesh.receiveShadow = p.receiveShadow !== false;
  }

  private createObject(o: EvaluatedObject3D): THREE_NS.Object3D {
    const T = host!.T;
    switch (o.kind) {
      case 'pointLight':
        return withShadows(new T.PointLight(0xffffff, 3));
      case 'directionalLight':
        return withShadows(new T.DirectionalLight(0xffffff, 3));
      case 'spotLight':
        return withShadows(new T.SpotLight(0xffffff, 3));
      case 'group':
        return new T.Group();
      case 'model':
        return new T.Group();
      case 'particles3d':
        return new T.Points(new T.BufferGeometry(), new T.PointsMaterial({ size: 0.05, vertexColors: true, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
      default:
        return new T.Mesh();
    }
  }

  /** Make everything again: pictures on the objects may be gone. */
  private forget(): void {
    for (const [id, e] of this.entries) this.remove(id, e);
    this.surfaces.forget();
    this.dropPresetLights();
    this.preset = '';
    this.drawn = '';
    this.models.clear();
  }

  private dropPresetLights(): void {
    for (const l of this.presetLights) {
      l.removeFromParent();
      (l as THREE_NS.Light).dispose?.();
    }
    this.presetLights = [];
  }

  private remove(id: string, e: Entry): void {
    e.object.removeFromParent();
    this.entries.delete(id);
    if ((e.object as THREE_NS.Mesh).isMesh) {
      this.geometries.release(e.geoKey);
      this.materials.release(e.matKey);
    } else if ((e.object as THREE_NS.Light).isLight) {
      (e.object as THREE_NS.SpotLight).target?.removeFromParent();
      (e.object as THREE_NS.Light).dispose();
    } else if (e.kind !== 'group') disposeObject(e.object); // what is in a group stands for itself
  }

  private syncPoints(e: Entry, o: EvaluatedObject3D, t: number) {
    const T = host!.T;
    const pts = e.object as THREE_NS.Points;
    const p = o.props;
    const count = Math.max(1, Math.min(200000, Math.round(num(p.count, 2000))));
    const key = JSON.stringify([count, p.spread, p.color, p.color2, p.distribution, p.seed]);
    if (key !== e.geoKey) {
      const pos = new Float32Array(count * 3);
      const col = new Float32Array(count * 3);
      const spread = num(p.spread, 6);
      const seed = num(p.seed, 7);
      const c1 = new T.Color(String(p.color ?? '#00E5FF'));
      const c2 = new T.Color(String(p.color2 ?? '#7C4DFF'));
      const dist = String(p.distribution ?? 'sphere');
      for (let i = 0; i < count; i++) {
        const a = hash01(seed, i, 1);
        const b = hash01(seed, i, 2);
        const c = hash01(seed, i, 3);
        let x: number, y: number, z: number;
        if (dist === 'cube') {
          x = (a - 0.5) * spread;
          y = (b - 0.5) * spread;
          z = (c - 0.5) * spread;
        } else if (dist === 'ring') {
          const ang = a * Math.PI * 2;
          const r = spread * 0.5 * (0.85 + b * 0.3);
          x = Math.cos(ang) * r;
          y = (c - 0.5) * spread * 0.05;
          z = Math.sin(ang) * r;
        } else if (dist === 'galaxy') {
          const arm = Math.floor(c * 3);
          const r = Math.pow(a, 0.6) * spread * 0.5;
          const ang = r * 1.6 + (arm * Math.PI * 2) / 3 + (b - 0.5) * 0.6;
          x = Math.cos(ang) * r;
          y = (hash01(seed, i, 4) - 0.5) * spread * 0.06;
          z = Math.sin(ang) * r;
        } else {
          const th = a * Math.PI * 2;
          const ph = Math.acos(2 * b - 1);
          const r = Math.cbrt(c) * spread * 0.5;
          x = r * Math.sin(ph) * Math.cos(th);
          y = r * Math.sin(ph) * Math.sin(th);
          z = r * Math.cos(ph);
        }
        pos.set([x, y, z], i * 3);
        const m = c1.clone().lerp(c2, hash01(seed, i, 5));
        col.set([m.r, m.g, m.b], i * 3);
      }
      pts.geometry.dispose();
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(pos, 3));
      g.setAttribute('color', new T.BufferAttribute(col, 3));
      pts.geometry = g;
      e.geoKey = key;
    }
    const mat = pts.material as THREE_NS.PointsMaterial;
    mat.size = num(p.size, 0.05);
    pts.rotation.y += 0; // rotation set by transform; add swirl
    pts.rotation.y = pts.rotation.y + num(p.speed, 0.3) * t;
  }

  private syncModel(e: Entry, o: EvaluatedObject3D, t: number, frame: ContentFrame) {
    const assetId = typeof o.props.asset === 'string' ? o.props.asset : '';
    if (!assetId) return;
    if (e.modelAsset !== assetId) {
      e.modelAsset = assetId;
      e.object.clear();
      e.mixer = undefined;
      e.loading = null;
      let promise = this.models.get(assetId);
      if (!promise) {
        const bytes = frame.services.assets.bytes(assetId);
        if (!bytes) return;
        const loader = new host!.addons.GLTFLoader();
        promise = bytes.then((b) => new Promise((resolve, reject) => loader.parse(b, '', (gltf) => resolve({ scene: gltf.scene, animations: gltf.animations }), reject)));
        this.models.set(assetId, promise);
      }
      const target = e.object;
      const loading = promise.then((m) => {
        if (e.modelAsset !== assetId) return;
        const inst = host!.addons.cloneSkinned(m.scene);
        inst.traverse((c) => {
          const mesh = c as THREE_NS.Mesh;
          if (mesh.isMesh) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
          }
        });
        target.add(inst);
        if (m.animations.length) {
          e.mixer = new host!.T.AnimationMixer(inst);
          (target.userData as Record<string, unknown>).clips = m.animations;
        }
        frame.services.invalidate();
      });
      e.loading = loading.then(
        () => frame.services.diagnose(`layer:${frame.layer.id}:${o.id}`, null),
        (err) => frame.services.diagnose(`layer:${frame.layer.id}:${o.id}`, `Model failed to load: ${String(err?.message ?? err)}`),
      ).finally(() => {
        if (e.modelAsset === assetId) e.loading = null;
      });
    }
    if (e.loading) frame.services.waitFor(e.loading);
    if (e.mixer) {
      const clips = ((e.object.userData as Record<string, unknown>).clips ?? []) as THREE_NS.AnimationClip[];
      const name = String(o.props.clip ?? '');
      const clip = clips.find((c) => c.name === name) ?? clips[0];
      if (clip) {
        const action = e.mixer.clipAction(clip);
        if (!action.isRunning()) {
          e.mixer.stopAllAction();
          action.play();
        }
        e.mixer.setTime(t * num(o.props.clipSpeed, 1));
      }
    }
  }

  bounds(): Rect {
    return { x: -this.size[0] / 2, y: -this.size[1] / 2, width: this.size[0], height: this.size[1] };
  }

  covers(point: Vec2): boolean {
    return this.filled || !!this.scene3d()?.pick(point);
  }

  scene3d(): SceneTools | null {
    const { scene, camera } = this;
    if (!host || !scene || !camera) return null;
    const { T } = host;
    // they were set for the last frame, but perhaps nothing had to be drawn since
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const view = new SceneView({ matrix: camera.matrixWorld.elements, fov: camera.fov, size: this.size, near: camera.near });
    const owners = new Map([...this.entries].map(([id, e]) => [e.object, id]));
    return {
      view,
      pick: (point) => {
        const { from, along } = view.sight(point);
        const ray = new T.Raycaster(new T.Vector3(...from), new T.Vector3(...along), camera.near, camera.far);
        ray.camera = camera;
        ray.params.Points.threshold = 4 * view.pixel([0, 0, 0]);
        for (const hit of ray.intersectObjects(scene.children, true)) {
          let id: string | undefined;
          let shown = true;
          for (let o: THREE_NS.Object3D | null = hit.object; o; o = o.parent) {
            shown &&= o.visible;
            id ??= owners.get(o);
          }
          if (id && shown) return { id, at: hit.point.toArray() };
        }
        return null;
      },
      place: (id) => {
        const object = this.entries.get(id)?.object;
        return object ? placeOf(T, object, (o) => owners.has(o)) : null;
      },
    };
  }

  destroy(): void {
    for (const [id, e] of this.entries) this.remove(id, e);
    this.surfaces.destroy();
    this.dropPresetLights();
    this.texture?.destroy(true);
    this.view.destroy();
  }
}

function disposeObject(obj: THREE_NS.Object3D) {
  obj.traverse((c) => {
    const m = c as THREE_NS.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE_NS.Material | THREE_NS.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}
