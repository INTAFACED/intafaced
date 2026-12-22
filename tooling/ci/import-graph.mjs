import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const RESOLVED = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs', '.json'];

export function workspace(root = ROOT) {
  const dirs = [];
  for (const g of ['apps', 'services', 'packages'])
    for (const d of existsSync(join(root, g)) ? readdirSync(join(root, g)) : [])
      if (existsSync(join(root, g, d, 'package.json'))) dirs.push(`${g}/${d}`);
  const pkg = Object.fromEntries(dirs.map((d) => [d, JSON.parse(readFileSync(join(root, d, 'package.json'), 'utf8'))]));
  const byName = Object.fromEntries(dirs.map((d) => [pkg[d].name, d]));
  const deps = Object.fromEntries(
    dirs.map((d) => [
      d,
      Object.keys({ ...pkg[d].dependencies, ...pkg[d].devDependencies, ...pkg[d].peerDependencies, ...pkg[d].optionalDependencies })
        .map((n) => byName[n])
        .filter(Boolean),
    ]),
  );
  return { dirs, byName, deps };
}

/**
 * The repository paths a file's text names to load: import and export specifiers, dynamic imports, require, `new URL()`,
 * a style sheet's @import and url(), a page's src and href. Each resolved against the file (`/x` from the customer
 * app's root), without its query or hash; a package name is left out. A path named in a comment counts too: more
 * importers, never fewer.
 */
export function importTargets(text, file) {
  const specs = [];
  for (const m of String(text).matchAll(
    /(?:\bfrom\s*|\bimport\s*\(\s*(?:\/\*[^*]*\*\/\s*)?|\bimport\s+|\brequire\s*\(\s*|\bnew\s+URL\s*\(\s*|@import\s+(?:url\(\s*)?|\burl\(\s*|\b(?:src|href)\s*=\s*)(['"`])([^'"`\n]+)\1/g,
  ))
    specs.push(m[2]);
  for (const m of String(text).matchAll(/\burl\(\s*([^'"`)\s]+)\s*\)/g)) specs.push(m[1]);
  const out = new Set();
  for (const raw of specs) {
    const s = raw.split(/[?#]/)[0];
    let p = null;
    if (/^\.\.?(\/|$)/.test(s)) p = posix.normalize(posix.join(posix.dirname(file), s));
    else if (s.startsWith('/') && file.startsWith('apps/customer/')) p = posix.normalize(`apps/customer${s}`);
    if (p && !p.startsWith('..')) out.add(p.replace(/\/$/, ''));
  }
  return [...out];
}

export function moduleKeys(f) {
  const keys = [f];
  const ext = posix.extname(f);
  if (RESOLVED.includes(ext)) {
    const base = f.slice(0, -ext.length);
    keys.push(base);
    if (posix.basename(base) === 'index') keys.push(posix.dirname(base));
    if (ext === '.ts' || ext === '.tsx') keys.push(`${base}.js`, `${base}.jsx`);
    if (ext === '.mts') keys.push(`${base}.mjs`);
  }
  return keys;
}
