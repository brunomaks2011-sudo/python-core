/** `npm start`: build everything and run the desktop app as it is shipped, but unpackaged. */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../apps/desktop', import.meta.url));
const electron = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('electron');
// the sandbox of Chromium does not work for root, which is common in containers
const flags = process.getuid?.() === 0 ? ['--no-sandbox'] : [];
spawn(electron, [...flags, app, ...process.argv.slice(2)], { stdio: 'inherit' }).on('exit', (code) => process.exit(code ?? 0));
