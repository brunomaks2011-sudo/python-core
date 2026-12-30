// Загрузка настоящих данных карты в Node для тестов симуляции.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadMapData } from '../game/js/map/data.js';
import { Env } from '../game/js/sim/env.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'game');
globalThis.fetch = async url => {
  const b = await readFile(join(root, String(url)));
  return { ok: true, status: 200, json: async () => JSON.parse(b.toString('utf8')) };
};
let env;
export async function loadEnv() { return env ??= new Env(await loadMapData('')); }
