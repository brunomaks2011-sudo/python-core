/**
 * Scripting harness: runs the real sandbox worker in the browser — scene scripts,
 * lockdown escape attempts, timeouts, macros, declarative round-trips and the
 * expression service feeding the renderer.
 */
import { createLayer, createProject, createScript, DEFAULT_SCENE_SCRIPT, generateCompositionCode, mergeScriptLayers, type Project } from '@nexus/core';
import type { Engine } from '@nexus/engine';
import { ExpressionService, ScriptRuntime } from '@nexus/scripting';

const createWorker = () => new Worker(new URL('../../packages/scripting/src/sandbox/sandboxWorker.ts', import.meta.url), { type: 'module' });

export async function scriptingTests(engine: Engine, out: HTMLElement): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = {};
  const runtime = new ScriptRuntime({ createWorker, timeoutMs: 4000 });
  runtime.prewarm();

  // 1. the default scene script, merged and rendered
  const project = createProject();
  const comp = project.compositions[0];
  const script = createScript({ code: DEFAULT_SCENE_SCRIPT, compositionId: comp.id });
  project.scripts.push(script);
  let t0 = performance.now();
  const scene = await runtime.runScene(project, script);
  r.sceneMs = Math.round(performance.now() - t0);
  if (!scene.ok) r.scene = scene.error;
  else {
    const m = mergeScriptLayers(comp, script.id, scene.value.layers);
    Object.assign(comp, { background: scene.value.comp.background ?? comp.background });
    r.scene = { layers: comp.layers.length, merge: m, warnings: scene.value.warnings };
  }
  // second run is warm
  t0 = performance.now();
  const again = await runtime.runScene(project, script);
  r.sceneWarmMs = Math.round(performance.now() - t0);
  r.sceneRerunSameIds = again.ok && again.value.layers.length === comp.layers.length;

  // 2. escape attempts: each line runs as its own script and must fail
  const attempts: Record<string, string> = {
    fetch: 'await fetch("https://example.com")',
    xhr: 'new XMLHttpRequest()',
    websocket: 'new WebSocket("wss://example.com")',
    importScripts: 'importScripts("https://example.com/x.js")',
    dynamicImport: 'await import("https://example.com/x.js")',
    functionImport: 'await (new Function("return imp" + "ort(\\"https://example.com/x.js\\")"))()',
    constructorImport: 'await (async function(){}).constructor("return imp" + "ort(\\"https://example.com/x.js\\")")()',
    evalImport: 'await eval("imp" + "ort(\\"https://example.com/x.js\\")")',
    timerString: 'setTimeout("1+1", 0)',
    postMessage: 'self.postMessage({ type: "result", id: 1, ok: true, value: {} })',
    indexedDB: 'indexedDB.open("x")',
    nestedWorker: 'new Worker("data:text/javascript,1")',
    navigator: 'navigator.sendBeacon("https://example.com", "x")',
    document: 'document.body',
  };
  const escapes: Record<string, string> = {};
  await Promise.all(
    Object.entries(attempts).map(async ([name, code]) => {
      const res = await runtime.runScene(project, { ...script, code });
      escapes[name] = res.ok ? 'NOT BLOCKED' : `blocked: ${res.error.message.slice(0, 90)}`;
    }),
  );
  r.escapes = escapes;

  // 3. an infinite loop is stopped by the timeout
  t0 = performance.now();
  const loop = await runtime.runScene(project, { ...script, code: 'while (true) {}' }, { timeoutMs: 1500 });
  r.infiniteLoop = { ok: loop.ok, ms: Math.round(performance.now() - t0), message: loop.ok ? '' : loop.error.message, timedOut: !loop.ok && !!loop.timedOut };

  // 4. syntax/runtime diagnostics with lines
  const bad = await runtime.runScene(project, { ...script, code: 'const a = 1;\n\nscene.create("circle", { radius: 5 }).effect("nope");' });
  r.runtimeError = bad.ok ? 'no error' : bad.error;
  r.syntaxCheck = await runtime.check('const x = ;', 'javascript', 'main');
  r.logs = (await runtime.runScene(project, { ...script, code: 'console.log("hello", { a: 1 }, [1, 2]); console.warn("careful")' })).logs.map((l) => `${l.level}: ${l.text}`);

  // 5. macro: stagger in-points of all layers, as one result project
  const macro = await runtime.runMacro(project, 'comp.layers.forEach((l, i) => { l.inPoint = i * 0.1; }); comp.add("text", { text: "macro", name: "FromMacro" });', { compId: comp.id, selection: [], time: 0 });
  r.macro = macro.ok ? { layers: macro.value.compositions[0].layers.length, lastIn: macro.value.compositions[0].layers.at(-1)?.inPoint, added: macro.value.compositions[0].layers.some((l) => l.name === 'FromMacro') } : macro.error;

  // 6. declarative round trip
  const code = generateCompositionCode(comp);
  const decl = await runtime.runDeclarative(project, code, comp.id);
  r.declarative = decl.ok ? { layers: decl.value.layers.length, same: JSON.stringify(decl.value.layers.map((l) => l.id)) === JSON.stringify(comp.layers.map((l) => l.id)) } : decl.error;

  // 7. expressions through the service, rendered by the engine
  const ep: Project = createProject({ width: 640, height: 360 });
  const ec = ep.compositions[0];
  ec.background = '#101418';
  const ctrl = createLayer('null', ec, { name: 'Ctrl' });
  ctrl.transform.rotation.expression = 'time * 90';
  const box = createLayer('shape', ec, { name: 'Box', props: { size: [120, 120], fill: '#00E5FF' } });
  box.transform.position.expression = '[thisComp.width / 2 + Math.sin(time * Math.PI) * 200, thisComp.height / 2]';
  box.transform.rotation.expression = 'thisComp.layer("Ctrl").transform.rotation';
  const hang = createLayer('shape', ec, { name: 'Hang', props: { size: [40, 40], fill: '#FF4FA3' } });
  hang.transform.rotation.expression = 'while (true) {}';
  ec.layers.push(hang, box, ctrl);
  let updates = 0;
  let errors: ReadonlyMap<string, string> = new Map();
  const svc = new ExpressionService({ createWorker, onUpdate: () => updates++, onErrors: (e) => (errors = new Map(e)), timeoutMs: 1500 });
  svc.setProject(ep);
  engine.setProject(ep);
  t0 = performance.now();
  await engine.renderExact(ec.id, 0.5, { quality: 1, expressions: svc.resolver });
  const firstMs = performance.now() - t0;
  const geo = engine.geometry(ec.id, box.id);
  const snap = engine.snapshot(640);
  snap.dataset.name = 'expressions';
  out.append(Object.assign(document.createElement('div'), { textContent: 'expressions t=0.5' }), snap);
  t0 = performance.now();
  svc.prefetch(ec.id, Array.from({ length: 60 }, (_, i) => i / 30));
  await svc.flush();
  const prefetchMs = performance.now() - t0;
  r.expressions = {
    firstFrameMs: Math.round(firstMs),
    prefetch60Ms: Math.round(prefetchMs),
    updates,
    boxAnchor: geo ? geo.anchor.map(Math.round) : null,
    rotationAt05: svc.resolver(ec.id, box.id, 'transform.rotation', 0.5),
    errors: Object.fromEntries(errors),
  };
  svc.dispose();
  runtime.dispose();
  return r;
}
