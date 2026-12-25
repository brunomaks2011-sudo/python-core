/**
 * NEXUS MOTION for the desktop: the main process.
 *
 * It owns everything the page must not have: files, API keys, the network and other
 * programs. The page asks for them over the channels in channels.ts, and every request is
 * checked here. See docs/SECURITY.md.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerSaveBlocker, protocol, safeStorage, screen, session, shell, type IpcMainEvent, type IpcMainInvokeEvent, type MenuItemConstructorOptions, type OpenDialogOptions } from 'electron';
import { basename, extname, join, resolve } from 'node:path';
import { CREDENTIALS, hostOf, isPrivateHost } from '../../../packages/ai/src/credentials';
import { createAnthropicLogin } from '../../../packages/ai/src/node/anthropicLogin';
import { FileAccess, PROJECT_EXTENSIONS } from './access';
import { AIHost, type AIRequest } from './aiHost';
import { GRANT, type EventChannel, type InvokeChannel, type SendChannel } from './channels';
import { chromiumFetch } from './chromium';
import { checkJob, Ffmpeg, findFfmpeg } from './ffmpeg';
import { serveMedia } from './media';
import { exists } from './names';
import { Outputs, type OutputItem } from './output';
import { filePath, ProjectFiles } from './projects';
import { Secrets, type SecretFile } from './secrets';
import { APP_ORIGIN, isAppPage, mayLoad, serveStudio } from './security';
import { JsonFile } from './store';

const NAME = 'NEXUS MOTION';

/* ------------------------------------------------------------------ start */

if (!app.isPackaged) {
  // earlier files win, real environment variables win over both
  for (const f of ['.env.local', '.env']) {
    try {
      process.loadEnvFile(join(app.getAppPath(), '..', '..', f));
    } catch {
      /* no such file */
    }
  }
}
const env = process.env;
/** Address of the development server (`npm run dev`); packaged apps ignore it. */
const devOrigin = !app.isPackaged && env.NEXUS_DEV_URL ? new URL(env.NEXUS_DEV_URL).origin : null;

app.setName(NAME);
app.setPath('userData', env.NEXUS_DATA_DIR ? resolve(env.NEXUS_DATA_DIR) : join(app.getPath('appData'), 'NEXUS MOTION'));
// containers run as root, where Chromium's sandbox cannot work (scripts/start.mjs passes the switch)
if (!app.commandLine.hasSwitch('no-sandbox')) app.enableSandbox();
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('disable-component-update');
// after the graphics driver has crashed a few times, Chromium would refuse to draw until the next start
app.disableDomainBlockingFor3DAPIs();
// for virtual machines without a graphics card
if (env.NEXUS_SOFTWARE_GL) for (const [k, v] of [['use-gl', 'angle'], ['use-angle', 'swiftshader'], ['enable-unsafe-swiftshader', '']]) app.commandLine.appendSwitch(k, v);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
  { scheme: 'nexus-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) app.exit(0);

/* ------------------------------------------------------------------ parts */

interface AppState {
  window?: { x?: number; y?: number; width: number; height: number; maximized: boolean };
  outputDir?: string;
  /** Servers someone allowed the app to talk to (compatible AI services). */
  servers?: string[];
}

const data = (name: string) => join(app.getPath('userData'), name);
const state = new JsonFile<AppState>(data('state.json'), () => ({}));
const settings = new JsonFile<Record<string, unknown>>(data('settings.json'), () => ({}));
const secretFile: SecretFile = new JsonFile(data('keys.json'), () => ({}));
const access = new FileAccess();
let win: BrowserWindow | null = null;

const ask = async (o: { message: string; detail?: string; ok: string }): Promise<boolean> => {
  const opts = { type: 'question' as const, title: NAME, message: o.message, detail: o.detail, buttons: [o.ok, 'Cancel'], defaultId: 0, cancelId: 1, noLink: true };
  return (await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response === 0;
};

const FILTERS: Record<string, string> = { nexus: 'NEXUS MOTION project', mp4: 'MP4 video', mov: 'QuickTime video', webm: 'WebM video', gif: 'Animated GIF', wav: 'WAV audio', png: 'PNG image', jpg: 'JPEG image', zip: 'ZIP archive' };

async function pickPath(opts: OpenDialogOptions): Promise<string | null> {
  const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts));
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

const dialogs = {
  async save({ path, extension, title }: { path: string; extension: string; title: string }): Promise<string | null> {
    const opts = { title, defaultPath: path, filters: extension ? [{ name: FILTERS[extension] ?? extension.toUpperCase(), extensions: [extension] }] : [], properties: ['createDirectory' as const, 'showOverwriteConfirmation' as const] };
    const r = await (win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts));
    if (r.canceled || !r.filePath) return null;
    if (!extension || extname(r.filePath).toLowerCase() === `.${extension}`) return r.filePath;
    // some systems do not add the extension, so the dialog has not checked this name
    const full = `${r.filePath}.${extension}`;
    return !(await exists(full)) || (await ask({ message: `Replace “${basename(full)}”?`, detail: 'A file with this name already exists.', ok: 'Replace' })) ? full : null;
  },
  openProject: (path: string) => pickPath({ title: 'Open project', defaultPath: path, properties: ['openFile'], filters: [{ name: FILTERS.nexus, extensions: PROJECT_EXTENSIONS.map((e) => e.slice(1)) }] }),
  folder: ({ title, button, path }: { title: string; button: string; path: string }) => pickPath({ title, buttonLabel: button, defaultPath: path, properties: ['openDirectory', 'createDirectory'] }),
};

const projects = new ProjectFiles({ dataDir: app.getPath('userData'), documents: app.getPath('documents'), access, dialogs, opened: (path) => app.addRecentDocument(path) });

const outputs = new Outputs({
  access,
  dialogs,
  startDir: async () => {
    const dir = (await state.read()).outputDir;
    return dir && (await exists(dir)) ? dir : app.getPath('videos');
  },
  used: (outputDir) => void state.update((s) => ({ ...s, outputDir })),
});

const ffmpeg = new Ffmpeg(() => findFfmpeg(env, app.isPackaged ? join(process.resourcesPath, 'ffmpeg') : null));

const envServer = hostOf(env.NEXUS_COMPATIBLE_BASE_URL?.trim() ?? '');
let login = createAnthropicLogin();
const secrets = new Secrets({
  file: secretFile,
  env,
  envHost: envServer,
  login: async () => !!(await login()),
  store: {
    // without a keyring, Linux would "encrypt" with a password that everyone knows
    available: async () => (process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())) && safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (s) => safeStorage.encryptStringAsync(s),
    decrypt: async (d) => {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(d);
      return { text: result, renew: shouldReEncrypt };
    },
  },
});
let ai: AIHost;

/* ------------------------------------------------------------------ requests of the page */

const fromApp = (e: IpcMainInvokeEvent | IpcMainEvent): boolean => !!win && e.sender === win.webContents && !!e.senderFrame && e.senderFrame === e.sender.mainFrame && isAppPage(e.senderFrame.url, devOrigin);

const emit = (channel: EventChannel, ...args: unknown[]) => {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, ...args);
};

const text = (v: unknown): string => {
  if (typeof v !== 'string') throw new Error('Invalid request');
  return v;
};
const textOrNull = (v: unknown): string | null => (v == null || v === '' ? null : text(v));
const bytes = (v: unknown): Uint8Array => {
  if (!(v instanceof Uint8Array)) throw new Error('Invalid request');
  return v;
};
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid request');
  return v as Record<string, unknown>;
};
const list = <T>(v: unknown, item: (x: unknown) => T): T[] => {
  if (!Array.isArray(v)) throw new Error('Invalid request');
  return v.map(item);
};

/** Ask once before the app talks to a server of someone's own choice. */
async function allowServers(hosts: string[]): Promise<void> {
  const known = new Set([...((await state.read()).servers ?? []), ...(envServer ? [envServer] : [])]);
  for (const host of hosts) {
    if (known.has(host)) continue;
    const local = isPrivateHost(host.replace(/:\d+$/, ''));
    if (!(await ask({ message: `Use the AI server at ${host}?`, detail: `Prompts, scenes and pictures that you send to this service will go to ${local ? 'this address on your computer or network' : 'this address'}.`, ok: 'Allow' }))) throw new Error(`${host} was not allowed`);
    known.add(host);
    await state.update((s) => ({ ...s, servers: [...(s.servers ?? []), host] }));
  }
}

const handlers: Record<InvokeChannel, (...args: unknown[]) => unknown> = {
  'project:recent': () => projects.recent(),
  'project:load': (path) => projects.load(text(path)),
  'project:open': () => projects.openWithDialog(),
  'project:save': (r) => {
    const { json, path, name, thumbnail } = record(r);
    return projects.save({ json: text(json), path: textOrNull(path), name: text(name), thumbnail: textOrNull(thumbnail) ?? undefined });
  },
  'project:forget': (path) => projects.forget(text(path)),
  'project:collect': (json) => projects.collect(text(json)),
  'project:startup': () => takeRequestedFile(),

  'recovery:write': (r) => {
    const { json, id, path } = record(r);
    return projects.writeRecovery({ json: text(json), id: textOrNull(id), path: textOrNull(path) });
  },
  'recovery:read': () => projects.readRecovery(),
  'recovery:clear': () => projects.clearRecovery(),
  'version:save': (r) => {
    const { projectId, json, label } = record(r);
    return projects.saveVersion({ projectId: text(projectId), json: text(json), label: text(label).slice(0, 200) });
  },
  'version:list': (id) => projects.listVersions(text(id)),
  'version:load': (id, version) => projects.loadVersion(text(id), text(version)),

  'asset:register': (path) => projects.register(text(path)),
  'asset:store': (r) => {
    const a = record(r);
    return projects.store(text(a.name), bytes(a.bytes));
  },

  'output:choose': (items) => outputs.choose(list(items, (i): OutputItem => ({ name: text(record(i).name), extension: text(record(i).extension).replace(/[^a-z0-9]/gi, '') }))),
  'output:save': (r) => {
    const o = record(r);
    return outputs.save({ data: bytes(o.data), name: text(o.name), path: textOrNull(o.path) });
  },
  'output:write': (r) => {
    const o = record(r);
    return outputs.writeFrame(text(o.folder), text(o.name), bytes(o.data));
  },
  'output:open': (path) => outputs.open(text(path)),
  'output:chunk': (id, chunk, position) => outputs.write(text(id), bytes(chunk), Number(position)),
  'output:close': (id, complete) => outputs.close(text(id), complete === true),

  'ffmpeg:available': () => ffmpeg.available(),
  'ffmpeg:begin': (job) => ffmpeg.begin({ ...checkJob(job), output: outputs.encoderTarget(record(job).output) }),
  'ffmpeg:write': (id, frame) => ffmpeg.write(text(id), bytes(frame)),
  'ffmpeg:finish': (id) => ffmpeg.finish(text(id)),
  'ffmpeg:abort': (id) => ffmpeg.abort(text(id)),

  'secrets:status': (names) => secrets.status(list(names, text)),
  'secrets:set': (name, value) => secrets.set(text(name), text(value)),
  'secrets:delete': (name) => secrets.delete(text(name)),

  'ai:fetch': (r) => {
    const q = record(r);
    const id = text(q.id);
    const req: AIRequest = { id, provider: text(q.provider), url: text(q.url), method: text(q.method), headers: Object.fromEntries(Object.entries(record(q.headers)).map(([k, v]) => [k, text(v)])), body: q.body == null ? null : bytes(q.body) };
    return ai.request(req, (chunk) => emit('ai:chunk', id, chunk), (error) => emit('ai:end', id, error ?? null));
  },
  'ai:abort': (id) => ai.abort(text(id)),
  'ai:download': (r) => {
    const q = record(r);
    return ai.download({ id: text(q.id), provider: text(q.provider), url: text(q.url) });
  },
  'ai:compatible-hosts': async (v) => {
    const hosts = list(v, text).map((h) => hostOf(`https://${h}`)).filter((h) => h !== null);
    ai.setCompatibleHosts([]);
    await secrets.setCompatibleHost(null);
    await allowServers(hosts);
    await secrets.setCompatibleHost(hosts[0] ?? null);
    ai.setCompatibleHosts(hosts);
  },
  'ai:compatible-base-url': () => (envServer ? env.NEXUS_COMPATIBLE_BASE_URL!.trim() : null),

  'settings:get': async (key) => {
    const all = await settings.read();
    return Object.hasOwn(all, text(key)) ? all[text(key)] : undefined;
  },
  'settings:set': (key, value) => {
    const k = text(key);
    if (k === '__proto__') throw new Error('Invalid request');
    return settings.update((all) => void (value === undefined ? delete all[k] : (all[k] = value))).then(() => {});
  },

  'shell:reveal': async (path) => {
    const p = resolve(filePath(path) ?? text(path));
    if (!access.isOutput(p) && !access.isProject(p) && !access.mayShow(p)) throw new Error('This file does not belong to the project');
    shell.showItemInFolder(p);
  },
};

let blocker: number | null = null;

const messages: Record<SendChannel, (...args: unknown[]) => void> = {
  'window:title': (title) => win?.setTitle(text(title)),
  /** 0..1 while rendering, null when idle, with a message when something is finished. */
  'window:progress': (value, message) => {
    const running = typeof value === 'number' && Number.isFinite(value);
    win?.setProgressBar(running ? Math.min(1, Math.max(0, value as number)) : -1);
    if (running && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
    if (!running && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
    if (typeof message === 'string' && win && !win.isFocused() && Notification.isSupported()) {
      const n = new Notification({ title: NAME, body: message.slice(0, 200) });
      n.on('click', () => win?.show());
      n.show();
    }
  },
  'app:ready': () => {
    pageReady = true;
    // a file that was opened while the page was still loading
    if (requested) emit('project:open-request', takeRequestedFile());
  },
  'app:close-response': (allow) => {
    closing = false;
    if (allow !== true) return;
    mayClose = true;
    win?.close();
  },
};

function listen(): void {
  for (const [channel, fn] of Object.entries(handlers)) {
    ipcMain.handle(channel, (e, ...args: unknown[]) => {
      if (!fromApp(e)) throw new Error('Refused');
      return fn(...args);
    });
  }
  for (const [channel, fn] of Object.entries(messages)) ipcMain.on(channel, (e, ...args: unknown[]) => fromApp(e) && fn(...args));
  // from the preload script, for files with a real path (see preload.ts)
  ipcMain.on(GRANT, (e, path: unknown) => {
    if (fromApp(e) && typeof path === 'string') access.pick(path);
    e.returnValue = true;
  });
}

/* ------------------------------------------------------------------ files opened from the system */

let requested: string | null = null;

const projectIn = (args: string[], cwd: string): string | null => {
  const p = args.find((a) => !a.startsWith('-') && extname(a).toLowerCase() === '.nexus');
  return p ? resolve(cwd, p) : null;
};

function requestFile(path: string | null): void {
  if (path) {
    access.pick(path);
    requested = path;
    if (pageReady) emit('project:open-request', takeRequestedFile());
  }
  if (win?.isMinimized()) win.restore();
  win?.focus();
}

function takeRequestedFile(): string | null {
  const p = requested;
  requested = null;
  return p;
}

app.on('open-file', (e, path) => {
  e.preventDefault();
  requestFile(path);
});
app.on('second-instance', (_e, argv, cwd) => requestFile(projectIn(argv.slice(1), cwd)));

/* ------------------------------------------------------------------ window */

let pageReady = false;
let closing = false;
let mayClose = false;

/** Links open in the browser, after a question when they lead to an unknown place. */
const KNOWN_SITES = new Set(CREDENTIALS.flatMap((c) => (c.keyUrl ? [new URL(c.keyUrl).host] : [])));
async function openLink(url: string): Promise<void> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return;
  }
  if (u.protocol !== 'https:') return;
  if (KNOWN_SITES.has(u.host) || (await ask({ message: `Open ${u.host} in your browser?`, detail: u.href.slice(0, 500), ok: 'Open' }))) await shell.openExternal(u.href);
}

app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    void openLink(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e) => {
    if (!isAppPage(e.url, devOrigin)) e.preventDefault();
  });
  contents.on('will-redirect', (e) => {
    if (!isAppPage(e.url, devOrigin)) e.preventDefault();
  });
  contents.on('will-attach-webview', (e) => e.preventDefault());
  contents.on('context-menu', (_ev, p) => {
    // panels have their own menus; text fields get the usual one
    if (!p.isEditable && !p.selectionText) return;
    const items: MenuItemConstructorOptions[] = p.isEditable
      ? [{ role: 'undo', enabled: p.editFlags.canUndo }, { role: 'redo', enabled: p.editFlags.canRedo }, { type: 'separator' }, { role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' }]
      : [{ role: 'copy' }];
    Menu.buildFromTemplate(items).popup({ window: win ?? undefined });
  });
});

async function createWindow(): Promise<void> {
  const saved = (await state.read()).window;
  // a screen may have been unplugged since
  const visible = saved?.x !== undefined && saved.y !== undefined && screen.getAllDisplays().some(({ workArea: a }) => saved.x! < a.x + a.width - 80 && saved.x! + saved.width > a.x + 80 && saved.y! >= a.y - 10 && saved.y! < a.y + a.height - 80);
  win = new BrowserWindow({
    width: saved?.width ?? 1600,
    height: saved?.height ?? 980,
    ...(visible ? { x: saved!.x, y: saved!.y } : {}),
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#0b0d12',
    title: NAME,
    icon: process.platform === 'linux' ? join(__dirname, 'icon.png') : undefined,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: false, backgroundThrottling: false },
  });
  if (saved?.maximized) win.maximize();
  const w = win;
  w.once('ready-to-show', () => w.show());

  const remember = () => {
    if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return;
    void state.update((s) => ({ ...s, window: { ...w.getNormalBounds(), maximized: w.isMaximized() } }));
  };
  let timer: NodeJS.Timeout | undefined;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(remember, 400);
  };
  for (const e of ['resize', 'move', 'maximize', 'unmaximize'] as const) w.on(e as 'resize', later);

  w.on('close', (e) => {
    clearTimeout(timer);
    remember();
    if (mayClose || !pageReady || w.webContents.isCrashed()) return;
    e.preventDefault();
    if (closing) return;
    closing = true;
    emit('app:before-close');
  });
  w.on('closed', () => {
    win = null;
    void shutDown();
  });

  w.webContents.on('did-start-navigation', (e) => {
    if (e.isMainFrame && !e.isSameDocument) {
      pageReady = closing = false;
      ai.abortAll();
    }
  });
  w.webContents.on('render-process-gone', async (_ev, { reason }) => {
    pageReady = closing = false;
    ai.abortAll();
    if (reason === 'clean-exit' || w.isDestroyed()) return;
    await Promise.allSettled([outputs.abortAll(), ffmpeg.abortAll()]);
    const r = await dialog.showMessageBox(w, { type: 'error', title: NAME, message: 'The studio stopped unexpectedly', detail: 'Unsaved work is stored every 20 seconds. Reopen the studio to get it back.', buttons: ['Reopen', 'Quit'], defaultId: 0, cancelId: 1, noLink: true });
    if (w.isDestroyed()) return;
    if (r.response === 0) w.webContents.reload();
    else w.destroy();
  });
  let asking = false;
  w.on('unresponsive', async () => {
    if (asking || !pageReady) return;
    asking = true;
    const r = await dialog.showMessageBox(w, { type: 'warning', title: NAME, message: 'The studio is not responding', detail: 'You can wait, or reload it and get back work from the last 20 seconds.', buttons: ['Wait', 'Reload'], defaultId: 0, cancelId: 0, noLink: true });
    asking = false;
    if (r.response === 1 && !w.isDestroyed()) w.webContents.forcefullyCrashRenderer();
  });
  w.webContents.on('before-input-event', (_ev, i) => {
    if (i.type === 'keyDown' && (!app.isPackaged || env.NEXUS_DEVTOOLS) && (i.key === 'F12' || (i.shift && (i.control || i.meta) && i.key.toLowerCase() === 'i'))) w.webContents.toggleDevTools();
  });

  await w.loadURL(devOrigin ?? `${APP_ORIGIN}/index.html`);
}

function buildMenu(): void {
  // the studio draws its own menu bar; macOS needs a system menu for its standard shortcuts
  if (process.platform !== 'darwin') return Menu.setApplicationMenu(null);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { role: 'windowMenu' },
    ]),
  );
}

/* ------------------------------------------------------------------ life cycle */

let ended = false;
async function shutDown(): Promise<void> {
  if (ended) return;
  ended = true;
  ai?.abortAll();
  await Promise.allSettled([outputs.abortAll(), ffmpeg.abortAll()]);
  await Promise.allSettled([state.flush(), settings.flush(), secretFile.flush(), projects.flush()]);
  app.quit();
}

app.on('window-all-closed', () => void shutDown());

// the studio has no spell checking; Electron would load dictionaries from the internet
app.on('session-created', (s) => {
  s.setSpellCheckerEnabled(false);
  s.setSpellCheckerLanguages([]);
});

void app.whenReady().then(async () => {
  const ses = session.defaultSession;
  const root = app.isPackaged ? join(app.getAppPath(), 'studio') : join(app.getAppPath(), '..', 'studio', 'dist');
  const origin = devOrigin ?? APP_ORIGIN;
  ses.protocol.handle('app', (req) => serveStudio(req, root));
  ses.protocol.handle('nexus-asset', (req) => serveMedia(req, access, origin));
  ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !mayLoad(d.url, devOrigin) }));
  const allowed = ['clipboard-read', 'clipboard-sanitized-write', 'fullscreen'];
  ses.setPermissionRequestHandler((_c, permission, done) => done(allowed.includes(permission)));
  ses.setPermissionCheckHandler((_c, permission) => allowed.includes(permission));

  // AI requests have a session of their own: no cookies, no cache, not the page's rules
  const aiFetch = chromiumFetch(session.fromPartition('ai', { cache: false }), `NEXUS-MOTION/${app.getVersion()}`);
  login = createAnthropicLogin(aiFetch);
  ai = new AIHost({ secrets, login: () => login(), fetch: aiFetch });

  buildMenu();
  listen();
  requested ??= projectIn(process.argv.slice(app.isPackaged ? 1 : 2), process.cwd());
  if (requested) access.pick(requested);
  await createWindow();
  // when the window is there and has read what it needs
  setTimeout(() => void projects.removeStrayMedia().catch((e: unknown) => console.error('Tidying up media failed:', e)), 20_000);
});
