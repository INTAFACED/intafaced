// What a heap snapshot holds: by kind, by constructor, the longest texts, and what keeps the most of it alive, with the way to it.
import fs from 'node:fs';
const [file, most = '45'] = process.argv.slice(2);
const mb = (n) => Math.round((n / 1048576) * 100) / 100;
const { snapshot: { meta }, nodes, edges, strings } = JSON.parse(fs.readFileSync(file, 'utf8'));
const F = meta.node_fields; const N = F.length; const E = meta.edge_fields.length;
const [nt, nn, ns, nc] = ['type', 'name', 'self_size', 'edge_count'].map((f) => F.indexOf(f));
const types = meta.node_types[nt]; const etypes = meta.edge_types[0];
const count = nodes.length / N;
const first = new Uint32Array(count + 1);
for (let i = 0, e = 0; i < count; i += 1) { first[i] = e; e += nodes[i * N + nc]; first[i + 1] = e; }
const add = (map, key, size) => { const was = map.get(key) ?? [0, 0]; was[0] += size; was[1] += 1; map.set(key, was); };
const kinds = new Map(); const makers = new Map(); const texts = [];
for (let i = 0; i < count; i += 1) {
  const type = types[nodes[i * N + nt]]; const size = nodes[i * N + ns]; const name = strings[nodes[i * N + nn]];
  add(kinds, type, size);
  if (type === 'object' || type === 'array' || type === 'native' || type === 'closure' || type === 'code' || type === 'object shape') add(makers, `${type} ${name.slice(0, 60)}`, size);
  if ((type === 'string' || type === 'concatenated string') && size > 8_192) texts.push([size, name.slice(0, 110).replace(/\s+/g, ' ')]);
}
const top = (map, n) => [...map].sort((a, b) => b[1][0] - a[1][0]).slice(0, n).map(([k, [s, c]]) => `${mb(s)} MB x${c} ${k}`);
console.log('kinds:', top(kinds, 14).join(' | '));
console.log('makers:', top(makers, 40).join(' | '));
texts.sort((a, b) => b[0] - a[0]);
console.log(`texts over 8 KB: ${texts.length}, ${mb(texts.reduce((s, [n]) => s + n, 0))} MB:`, texts.slice(0, 14).map(([s, t]) => `${mb(s)} ${t}`).join(' | '));
// by package: the text of its files, what V8 made of them, and the functions that live
{
  const edgeTo = (n, want) => { for (let e = first[n]; e < first[n + 1]; e += 1) if (etypes[edges[e * E]] !== 'element' && etypes[edges[e * E]] !== 'hidden' && strings[edges[e * E + 1]] === want) return edges[e * E + 2] / N; return -1; };
  const packageOf = (url) => { const m = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(url) ?? /((?:packages|services|apps|tooling)\/[^/]+)/.exec(url); return m ? m[1] : url.startsWith('node:') ? 'node itself' : url.slice(0, 40) || '(none)'; };
  const by = new Map(); const row = (k) => by.get(k) ?? by.set(k, { files: 0, text: 0, code: 0, live: 0 }).get(k);
  const ofScript = new Map();
  for (let i = 0; i < count; i += 1) {
    const type = types[nodes[i * N + nt]];
    if (type !== 'code') continue;
    const source = edgeTo(i, 'source'); if (source < 0) continue;
    const pkg = packageOf(strings[nodes[i * N + nn]]); ofScript.set(i, pkg);
    const r = row(pkg); r.files += 1; r.text += nodes[source * N + ns];
  }
  for (let i = 0; i < count; i += 1) {
    const type = types[nodes[i * N + nt]]; if (type !== 'code' && type !== 'closure') continue;
    if (type === 'code') { const sc = edgeTo(i, 'script'); const pkg = sc >= 0 && ofScript.get(sc); if (!pkg) continue; let size = nodes[i * N + ns]; for (let e = first[i]; e < first[i + 1]; e += 1) { const to = edges[e * E + 2] / N; if (types[nodes[to * N + nt]] === 'code' && !ofScript.has(to)) size += nodes[to * N + ns]; } row(pkg).code += size; }
    else { const shared = edgeTo(i, 'shared'); const sc = shared >= 0 ? edgeTo(shared, 'script') : -1; const pkg = sc >= 0 && ofScript.get(sc); if (pkg) row(pkg).live += nodes[i * N + ns]; }
  }
  const list = [...by].map(([k, r]) => [k, r, r.text + r.code + r.live]).sort((a, b) => b[2] - a[2]);
  console.log(`packages: ${list.length}, ${mb(list.reduce((s, [, , t]) => s + t, 0))} MB`);
  for (const [k, r, t] of list.slice(0, 45)) console.log(`   ${String(mb(t)).padStart(6)} MB ${k.padEnd(44)} ${r.files} files, text ${mb(r.text)}, code ${mb(r.code)}, functions ${mb(r.live)}`);
}
// dominators (Cooper, Harvey, Kennedy)
const order = new Int32Array(count).fill(-1); const post = new Uint32Array(count); let seen = 0;
const parent = new Int32Array(count).fill(-1); const via = new Int32Array(count).fill(-1);
const stack = [0]; const at = new Uint32Array(count); const open = new Uint8Array(count); open[0] = 1;
const weak = etypes.indexOf('weak');
while (stack.length) {
  const n = stack.at(-1); const e = first[n] + at[n];
  if (e >= first[n + 1]) { order[n] = seen; post[seen] = n; seen += 1; stack.pop(); continue; }
  at[n] += 1;
  if (edges[e * E] === weak) continue;
  const to = edges[e * E + 2] / N;
  if (open[to]) continue;
  open[to] = 1; stack.push(to);
}
// the shortest way from the root to each, for the reader
{
  const near = new Uint8Array(count); near[0] = 1;
  for (let line = [0]; line.length; ) {
    const next = [];
    for (const n of line) for (let e = first[n]; e < first[n + 1]; e += 1) {
      if (edges[e * E] === weak) continue;
      const to = edges[e * E + 2] / N;
      if (near[to]) continue;
      near[to] = 1; parent[to] = n; via[to] = e; next.push(to);
    }
    line = next;
  }
}
const preds = new Uint32Array(count + 1);
for (let n = 0; n < count; n += 1) if (open[n]) for (let e = first[n]; e < first[n + 1]; e += 1) if (edges[e * E] !== weak) preds[edges[e * E + 2] / N + 1] += 1;
for (let i = 0; i < count; i += 1) preds[i + 1] += preds[i];
const from = new Uint32Array(preds[count]); const fill = preds.slice();
for (let n = 0; n < count; n += 1) if (open[n]) for (let e = first[n]; e < first[n + 1]; e += 1) if (edges[e * E] !== weak) from[fill[edges[e * E + 2] / N]++] = n;
const dom = new Int32Array(count).fill(-1); dom[0] = 0;
for (let changed = true; changed; ) {
  changed = false;
  for (let k = seen - 2; k >= 0; k -= 1) {
    const n = post[k]; let d = -1;
    for (let p = preds[n]; p < preds[n + 1]; p += 1) {
      let a = from[p]; if (dom[a] < 0) continue;
      if (d < 0) { d = a; continue; }
      while (a !== d) { while (order[a] < order[d]) a = dom[a]; while (order[d] < order[a]) d = dom[d]; }
    }
    if (d >= 0 && dom[n] !== d) { dom[n] = d; changed = true; }
  }
}
const kept = new Float64Array(count);
for (let k = 0; k < seen; k += 1) { const n = post[k]; kept[n] += nodes[n * N + ns]; if (n !== 0) kept[dom[n]] += kept[n]; }
const label = (n) => `${strings[nodes[n * N + nn]].slice(0, 50) || types[nodes[n * N + nt]]}`;
const way = (n) => { const out = []; for (let a = n, i = 0; a > 0 && i < 9; a = parent[a], i += 1) { const e = via[a]; const kind = etypes[edges[e * E]]; const named = edges[e * E + 1]; out.unshift(`${kind === 'element' || kind === 'hidden' ? `[${named}]` : strings[named].slice(0, 40)}:${label(a).slice(0, 34)}`); } return out.join(' > '); };
const big = [];
for (let n = 1; n < count; n += 1) if (open[n] && kept[n] > 150_000) big.push(n);
big.sort((a, b) => kept[b] - kept[a]);
// one line for each thing that keeps much itself, not for every step on the way to it
const shown = big.filter((n) => { let most1 = 0; for (let e = first[n]; e < first[n + 1]; e += 1) { const to = edges[e * E + 2] / N; if (dom[to] === n) most1 = Math.max(most1, kept[to]); } return most1 < kept[n] * 0.7; });
for (const n of shown.slice(0, Number(most))) console.log(`  ${String(mb(kept[n])).padStart(6)} MB  ${way(n)}`);
