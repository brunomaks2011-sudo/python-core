/**
 * The software and fonts that the studio is made of, with their licenses. The module
 * `virtual:licenses` is written from what is installed, so the list cannot be out of date.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

export interface PackageLicense {
  name: string;
  version: string;
  /** Short name of the license, such as MIT. */
  license: string;
  homepage: string;
  /** The license and the notices that come with the package. */
  text: string;
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice|ofl|third.?party.?notices)([.-].*)?$/i;

/** Packages under the MIT license that forget to bring it along: what it says in their repositories. */
const MIT: Record<string, string> = {
  dockview: 'Copyright (c) 2021 mathuo',
  'dockview-core': 'Copyright (c) 2021 mathuo',
  standardwebhooks: 'Copyright (c) 2023 Standard Webhooks',
};
const mitText = (copyright: string) => `MIT License

${copyright}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/** The address of a repository as people open it. */
const repository = (r: string | { url?: string } | undefined) =>
  ((typeof r === 'string' ? r : r?.url) ?? '')
    .replace(/^git\+/, '')
    .replace(/^(git|ssh):\/\/(git@)?/, 'https://')
    .replace(/\.git$/, '')
    .replace(/^(github:)?([\w.-]+\/[\w.-]+)$/, 'https://github.com/$2');

/** Where Node finds a package when it is imported from `dir`. */
function find(dir: string, name: string): string | null {
  for (let at = dir; ; at = path.dirname(at)) {
    const place = path.join(at, 'node_modules', name);
    if (existsSync(path.join(place, 'package.json'))) return realpathSync(place);
    if (at === path.dirname(at)) return null;
  }
}

/** All packages that the one in `dir` needs to run, without our own and those that only have types. */
export function collectLicenses(dir: string): PackageLicense[] {
  const found = new Map<string, PackageLicense>();
  const seen = new Set<string>();
  const visit = (place: string) => {
    if (seen.has(place)) return;
    seen.add(place);
    const pkg = JSON.parse(readFileSync(path.join(place, 'package.json'), 'utf8'));
    if (!pkg.private) {
      const files = readdirSync(place).filter((f) => LICENSE_FILE.test(f)).sort();
      found.set(`${pkg.name}@${pkg.version}`, {
        name: pkg.name,
        version: pkg.version,
        license: pkg.license?.type ?? pkg.license ?? 'see text',
        homepage: pkg.homepage ?? repository(pkg.repository),
        text: files.map((f) => readFileSync(path.join(place, f), 'utf8').trim()).join('\n\n') || (MIT[pkg.name] ? mitText(MIT[pkg.name]) : ''),
      });
    }
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      const next = name.startsWith('@types/') || name === '@webgpu/types' ? null : find(place, name);
      if (next) visit(next);
    }
  };
  visit(realpathSync(dir));
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function licenses(dir: string): Plugin {
  const id = 'virtual:licenses';
  return {
    name: 'nexus-licenses',
    resolveId: (x) => (x === id ? `\0${id}` : undefined),
    load: (x) => (x === `\0${id}` ? `export default ${JSON.stringify(collectLicenses(dir))};` : undefined),
  };
}
