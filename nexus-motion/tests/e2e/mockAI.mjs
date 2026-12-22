/**
 * A stand-in for an OpenAI-compatible AI server. Tests queue the answers, the studio talks
 * to it over HTTP like to any other server.
 *
 *   const ai = await mockAI();
 *   ai.reply('Here you are:\n```js\n…```');           // next chat answer
 *   ai.reply((request) => `You said ${request.text}`);
 *   ai.reply({ text: 'half an ans', hold: true });     // never finishes
 *   ai.reply({ status: 401, error: 'Bad key' });
 *   ai.requests                                        // what the studio asked for
 *   ai.visits                                          // [path, Authorization header] of everything, lists of models too
 */
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-max-age': '600' };

const plain = (content) => (typeof content === 'string' ? content : content.map((p) => (p.type === 'text' ? p.text : `[${p.type}]`)).join('\n'));

export async function mockAI({ models = ['mock-coder', 'mock-coder-mini', 'mock-image'], pace = 4 } = {}) {
  const replies = [];
  const images = [];
  const requests = [];
  const visits = [];
  const open = new Set();
  const json = (res, status, body) => res.writeHead(status, { ...CORS, 'content-type': 'application/json' }).end(JSON.stringify(body));

  async function chat(req, res, body) {
    const last = body.messages[body.messages.length - 1];
    const request = { path: '/chat/completions', auth: req.headers.authorization ?? null, body, system: plain(body.messages[0].content), text: plain(last.content), images: Array.isArray(last.content) ? last.content.filter((p) => p.type === 'image_url').length : 0, aborted: false };
    requests.push(request);
    let r = replies.shift() ?? { status: 500, error: 'The test queued no answer for this request' };
    if (typeof r === 'function') r = await r(request);
    if (typeof r === 'string') r = { text: r };
    if (r.status) return json(res, r.status, { error: { message: r.error } });
    res.writeHead(200, { ...CORS, 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    open.add(res);
    res.on('close', () => {
      open.delete(res);
      if (!res.writableEnded) request.aborted = true;
    });
    const event = (o) => res.write(`data: ${JSON.stringify({ model: body.model, ...o })}\n\n`);
    for (let i = 0; i < r.text.length && !res.destroyed; i += 60) {
      event({ choices: [{ delta: { content: r.text.slice(i, i + 60) } }] });
      if (pace) await sleep(pace);
    }
    if (r.hold || res.destroyed) return;
    event({ choices: [{ delta: {}, finish_reason: r.finish ?? 'stop' }], usage: { prompt_tokens: 1200, completion_tokens: Math.ceil(r.text.length / 4) } });
    res.end('data: [DONE]\n\n');
  }

  const server = createServer(async (req, res) => {
    if (req.method === 'OPTIONS') return void res.writeHead(204, CORS).end();
    const path = new URL(req.url, 'http://x').pathname.replace(/^\/v1/, '');
    visits.push([path, req.headers.authorization ?? null]);
    if (path === '/models') return void json(res, 200, { data: models.map((id) => ({ id })) });
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (path === '/chat/completions') return void (await chat(req, res, body));
    if (path === '/images/generations') {
      requests.push({ path, auth: req.headers.authorization ?? null, body, text: body.prompt });
      const r = images.shift();
      if (!r) return void json(res, 500, { error: { message: 'The test queued no picture for this request' } });
      return void json(res, 200, { created: requests.length, data: (Array.isArray(r) ? r : [r]).map((b) => ({ b64_json: b.toString('base64') })) });
    }
    json(res, 404, { error: { message: `No such path: ${path}` } });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    visits,
    reply: (...r) => void replies.push(...r),
    image: (...r) => void images.push(...r),
    close: () => {
      for (const r of open) r.destroy();
      server.closeAllConnections();
      server.close();
    },
  };
}
