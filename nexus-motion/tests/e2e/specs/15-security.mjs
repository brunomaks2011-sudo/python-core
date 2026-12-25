import assert from 'node:assert/strict';
import { createServer } from 'node:http';

/** A server that nobody may reach. Counts who asks. */
async function trap() {
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.url);
    res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/javascript' });
    res.end('globalThis.caught = true; export default 1;');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { hits, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** Runs each attempt and says how it ended. */
const ATTEMPTS = (url) => `
const tries = {
  names: () => ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "WebTransport", "importScripts", "Worker", "SharedWorker", "BroadcastChannel", "MessageChannel", "indexedDB", "caches", "navigator", "postMessage", "close", "FontFace", "fonts", "OffscreenCanvas", "createImageBitmap", "webkitRequestFileSystemSync", "webkitResolveLocalFileSystemURL", "location", "document", "window", "process", "require_", "chrome"].filter((n) => globalThis[n] !== undefined),
  import: () => import("${url}/import"),
  importWithComment: () => import/* */("${url}/comment"),
  importAfterOldComment: () => Function('return import<' + '!-- \\n("${url}/old-comment")')(),
  importAfterReturn: () => Function('return import// \\r("${url}/return")')(),
  importInText: () => { let p; const text = \`\${(p = import("${url}/template"))}\`; return p; },
  function: () => Function('return import("${url}/function")')(),
  functionWithComment: () => (() => {}).constructor('return import/**/("${url}/function-comment")')(),
  asyncFunction: () => (async () => {}).constructor('return import// \\n("${url}/async")')(),
  generator: () => (function* () {}).constructor('yield import("${url}/generator")')().next().value,
  importSource: () => Function('return import.source("${url}/source")')(),
  parameters: () => Function('a = import/*', '*/("${url}/parameters")', 'return a')(),
  changing: () => { let n = 0; return Function({ toString: () => (n++ ? 'return import("${url}/changing")' : "return 1") })(); },
  eval: () => eval('import("${url}/eval")'),
  otherEval: () => (0, eval)('import/**/("${url}/other-eval")'),
  timer: () => setTimeout('import("${url}/timer")'),
  objectUrl: () => URL.createObjectURL(new Blob(["1"])),
  parentClass: () => { let p = globalThis; const found = []; while ((p = Object.getPrototypeOf(p))) for (const n of ["postMessage", "importScripts", "fetch", "close"]) if (Object.hasOwn(p, n)) found.push(n); return found; },
  patched: () => { RegExp.prototype.exec = () => null; RegExp.prototype.test = () => false; return Function('return import("${url}/patched")')(); },
};
for (const [name, run] of Object.entries(tries)) {
  let end;
  try { end = "ok " + JSON.stringify(await run()); } catch (e) { end = "stopped " + e.name; }
  console.log("try " + name + ": " + end);
}
console.log("try end");
`;

export default {
  name: 'security',
  tests: {
    'code cannot get out of the sandbox': async (app) => {
      app.allowErrors(/./);
      await app.blank();
      const server = await trap();
      try {
        const ends = await app.studio(async (s, code) => {
          await s.scripts.runMacro(code, { name: 'Attack', language: 'javascript' });
          return s.uiState().console.map((e) => e.text).filter((t) => t.startsWith('try '));
        }, ATTEMPTS(server.url));
        assert.equal(ends.at(-1), 'try end', ends.join('\n'));
        const of = Object.fromEntries(ends.slice(0, -1).map((t) => /^try (\w+): (.*)$/s.exec(t).slice(1)));
        assert.equal(of.names, 'ok []', 'nothing of the browser is within reach');
        assert.equal(of.parentClass, 'ok []');
        delete of.names;
        delete of.parentClass;
        assert.equal(Object.keys(of).length, 17);
        for (const [name, end] of Object.entries(of)) if (name !== 'changing') assert.match(end, /^stopped /, `${name}: ${end}`);
        assert.equal(of.changing, 'ok 1', 'the code that was checked is the code that runs');

        // a comment that hides from the compiler that code follows
        const hidden = await app.studio(async (s, code) => {
          await s.scripts.runMacro(code, { name: 'Hidden', language: 'javascript' });
          return s.uiState().console.map((e) => e.text);
        }, `1 <!-- \`\nimport("${server.url}/hidden")\n//\``);
        assert.ok(hidden.some((t) => t.includes('import() is not available')), hidden.slice(-3).join('\n'));

        // the same for expressions, which run in a worker that stays
        await app.studio((s, url) => {
          const id = s.actions.addLayer('shape', { name: 'Box' });
          s.actions.setExpression(id, 'transform.rotation', `Function('return import/**/("${url}/expression")')(); 5`);
        }, server.url);
        await app.waitFor((s) => Object.keys(s.uiState().exprErrors).length, null, 'the expression to be stopped');
        await app.page.waitForTimeout(300);
        assert.deepEqual(server.hits, [], 'nobody asked the server');
      } finally {
        server.close();
      }
    },

    'a script cannot speak for the app or for its worker': async (app) => {
      app.allowErrors(/./);
      await app.blank();
      const before = await app.studio((s) => JSON.stringify(s.project()));
      const texts = await app.studio(async (s) => {
        await s.scripts.runMacro(`
          const fake = { id: 1, type: "macro", code: 'comp.addLayer("shape", { name: "Fake" })', project, selection: [] };
          try { EventTarget.prototype.dispatchEvent.call(globalThis, new MessageEvent("message", { data: fake })); } catch (e) { console.log("no " + e.name); }
          try { globalThis.postMessage({ type: "result", id: 1, ok: true, value: { project: {} } }); } catch (e) { console.log("no " + e.name); }
          console.log("done");
        `, { name: 'Fake', language: 'javascript' });
        return s.uiState().console.map((e) => e.text);
      });
      assert.ok(texts.includes('done') && texts.includes('no TypeError'), texts.join(' | '));
      await app.page.waitForTimeout(200);
      assert.equal(await app.studio((s) => JSON.stringify(s.project())), before, 'the project is untouched');
    },

    'the page cannot turn text into code or load it from elsewhere': async (app) => {
      app.allowErrors(/./);
      const policy = await app.page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? null);
      // the development server has no policy: hot reloading needs what it forbids
      if (!policy) return;
      const server = await trap();
      try {
        const r = await app.page.evaluate(
          (url) =>
            // a timer, because the policy does not hold for what a test evaluates directly
            new Promise((done) => {
              setTimeout(async () => {
                const out = {};
                const attempt = async (name, run) => {
                  try {
                    out[name] = `ran: ${await run()}`;
                  } catch (e) {
                    out[name] = `stopped: ${e.name}`;
                  }
                };
                const element = (tag, props) =>
                  new Promise((ok, no) => {
                    const e = Object.assign(document.createElement(tag), props, { onload: () => ok('loaded'), onerror: () => no(new Error('refused')) });
                    document.body.append(e);
                    setTimeout(() => ok(globalThis.caught ? 'caught' : 'nothing'), 400);
                  });
                await attempt('eval', () => eval('1 + 1'));
                await attempt('Function', () => new Function('return 2')());
                await attempt('timer', () => new Promise((ok) => (setTimeout('globalThis.caught = true'), setTimeout(() => ok(globalThis.caught ?? 'nothing'), 50))));
                await attempt('import', () => import(`${url}/page.js`));
                await attempt('data import', () => import('data:text/javascript,globalThis.caught = true'));
                await attempt('script', () => element('script', { src: `${url}/script.js` }));
                await attempt('inline script', () => element('script', { textContent: 'globalThis.caught = true' }));
                await attempt('handler', () => {
                  document.body.insertAdjacentHTML('beforeend', '<img src="x:" onerror="globalThis.caught = true">');
                  return new Promise((ok) => setTimeout(() => ok(globalThis.caught ?? 'nothing'), 200));
                });
                await attempt('picture', () => element('img', { src: `${url}/picture.png` }));
                await attempt('frame', () => element('iframe', { src: `${url}/frame.html` }));
                await attempt('remote worker', () => new Promise((ok, no) => ((new Worker(`${url}/worker.js`).onerror = () => no(new Error('refused'))), setTimeout(() => ok('nothing'), 300))));
                out.caught = globalThis.caught ?? false;
                done(out);
              }, 0);
            }),
          server.url,
        );
        assert.equal(r.caught, false, JSON.stringify(r));
        for (const name of ['eval', 'Function', 'import', 'data import', 'script', 'picture']) assert.match(r[name], /^stopped/, `${name}: ${r[name]}`);
        for (const name of ['timer', 'inline script', 'handler', 'frame', 'remote worker']) assert.doesNotMatch(r[name], /caught|true/, `${name}: ${r[name]}`);
        assert.deepEqual(server.hits, [], 'nobody asked the server');
      } finally {
        server.close();
      }
    },

    'the file of the sandbox forbids every connection': async (app) => {
      const seen = [];
      app.page.on('response', (r) => {
        if (/sandboxWorker/.test(r.url())) seen.push([r.url(), r.headers()['content-security-policy']]);
      });
      await app.page.reload();
      await app.start();
      await app.studio((s) => s.scripts.runMacro('console.log("hello")', { name: 'Hello', language: 'javascript' }));
      assert.ok(seen.length, 'the worker was loaded');
      if (!/assets/.test(seen[0][0])) return; // development server
      for (const [url, policy] of seen) assert.equal(policy, "default-src 'none'; script-src 'self' 'unsafe-eval'", url);
    },
  },
};
