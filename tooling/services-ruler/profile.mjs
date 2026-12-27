// Reads a .cpuprofile: where the processor's time went, by package and by function, garbage collection and idle time named.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const where = (url, repo) => {
  if (!url) return '(engine)';
  if (url.startsWith('node:')) return url;
  let file = url.replace(/\?.*$/, '');
  if (file.startsWith('file:')) file = fileURLToPath(file);
  const inner = file.lastIndexOf('/node_modules/');
  if (inner >= 0) return file.slice(inner + 14);
  return file.startsWith(repo) ? file.slice(repo.length + 1) : file;
};
const packageOf = (place) => {
  if (place.startsWith('(') || place.startsWith('node:')) return place.replace(/^node:internal\/([^/]+).*/, 'node:internal/$1');
  const parts = place.split('/');
  if (['services', 'packages', 'tooling'].includes(parts[0])) return parts.slice(0, 2).join('/');
  return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
};

export function read(file, repo) {
  const { nodes, samples, timeDeltas } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const self = new Map();
  samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + Math.max(0, timeDeltas[i])));
  const byFunction = new Map();
  const byPackage = new Map();
  let idle = 0;
  let busy = 0;
  for (const n of nodes) {
    const us = self.get(n.id) ?? 0;
    if (!us) continue;
    const { functionName, url, lineNumber } = n.callFrame;
    if (functionName === '(idle)') {
      idle += us;
      continue;
    }
    busy += us;
    const place = where(url, repo);
    const name = place === '(engine)' ? functionName || '(engine)' : `${functionName || '(top level)'} ${place}:${lineNumber + 1}`;
    byFunction.set(name, (byFunction.get(name) ?? 0) + us);
    const pack = place === '(engine)' ? (functionName.startsWith('(') ? functionName : '(engine)') : packageOf(place);
    byPackage.set(pack, (byPackage.get(pack) ?? 0) + us);
  }
  // Time under a function, its callees included, each function counted once on a path.
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const under = new Map();
  const walk = (root) => {
    const todo = [[root, new Set(), false]];
    const order = [];
    const parent = new Map();
    while (todo.length) {
      const [n] = todo.pop();
      order.push(n);
      for (const c of n.children ?? []) {
        parent.set(c, n.id);
        todo.push([byId.get(c)]);
      }
    }
    const total = new Map(order.map((n) => [n.id, self.get(n.id) ?? 0]));
    for (const n of order.reverse()) if (parent.has(n.id)) total.set(parent.get(n.id), total.get(parent.get(n.id)) + total.get(n.id));
    const nameOf = (n) => `${n.callFrame.functionName || '(top level)'} ${where(n.callFrame.url, repo)}:${n.callFrame.lineNumber + 1}`;
    for (const n of order) {
      const mine = nameOf(n);
      let up = parent.get(n.id);
      let again = false;
      while (up !== undefined && !again) {
        again = nameOf(byId.get(up)) === mine;
        up = parent.get(up);
      }
      if (!again) under.set(mine, (under.get(mine) ?? 0) + total.get(n.id));
    }
  };
  walk(nodes[0]);
  return { busyMs: busy / 1000, idleMs: idle / 1000, byFunction, byPackage, under };
}

export function topOf(file, repo, n = 22) {
  const p = read(file, repo);
  const list = (map, k, keep = () => true) =>
    [...map]
      .filter(([name]) => keep(name))
      .sort((a, b) => b[1] - a[1])
      .slice(0, k)
      .map(([name, us]) => `${(us / 1000).toFixed(1).padStart(9)} ms ${((us / 10 / p.busyMs)).toFixed(1).padStart(5)}%  ${name}`)
      .join('\n');
  return [
    `busy ${p.busyMs.toFixed(0)} ms, idle ${p.idleMs.toFixed(0)} ms`,
    'by package:',
    list(p.byPackage, 14),
    'by function, its own time:',
    list(p.byFunction, n),
    'our own functions, with what they call:',
    list(p.under, n, (name) => / (services|packages)\//.test(name)),
  ].join('\n');
}
