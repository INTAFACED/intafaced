import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from './ast.mjs';

export function typeParametersIn(node) {
  const names = new Set();
  walk(node, (n) => {
    for (const tp of n.typeParameters?.params ?? []) if (tp.name?.name) names.add(tp.name.name);
  });
  return names;
}

const manifests = new Map();
function manifest(file) {
  if (!manifests.has(file)) {
    let json = null;
    try {
      json = JSON.parse(readFileSync(file, 'utf8'));
    } catch {}
    manifests.set(file, json);
  }
  return manifests.get(file);
}
const depsOf = (m) => ({ ...m?.dependencies, ...m?.peerDependencies });

const packageOf = (spec) =>
  spec
    .split('/')
    .slice(0, spec.startsWith('@') ? 2 : 1)
    .join('/');

export function packageRefusal(repo, spec) {
  const pkg = packageOf(spec);
  if (pkg in depsOf(manifest(join(repo, 'packages/contracts/package.json')))) return null;
  const local = pkg.startsWith('@intafaced/') ? manifest(join(repo, 'packages', pkg.slice('@intafaced/'.length), 'package.json')) : null;
  if (local && '@intafaced/contracts' in depsOf(local)) return "which depends on @intafaced/contracts, so contracts can't import it";
  return 'which contracts does not depend on';
}
