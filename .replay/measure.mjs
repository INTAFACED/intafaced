// Reads one Claude Code transcript and says what the build cost: node measure.mjs <transcript.jsonl>
import { existsSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const D = '/opt/replay', ev = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
const ready = Date.parse(readFileSync(`${D}/ready`, 'utf8').trim()), pr = existsSync(`${D}/pr.json`) ? Date.parse(JSON.parse(readFileSync(`${D}/pr.json`)).at) : null;
const base = readFileSync(`${D}/base`, 'utf8').trim(), changed = execFileSync('git', ['diff', '--name-only', base], { encoding: 'utf8' }).split('\n').filter(Boolean);
const first = Date.parse(ev.find((e) => e.type === 'user' && !e.isMeta)?.timestamp ?? ev.find((e) => e.timestamp)?.timestamp), t0 = Math.max(first, ready), end = pr ?? Date.parse(ev.filter((e) => e.timestamp).at(-1).timestamp);
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x.text ?? (x.type === 'image' ? 'i'.repeat(6000) : '')).join('') : '');
const calls = [], byId = {}, req = {}; let compactions = 0;
for (const e of ev) {
  const at = Date.parse(e.timestamp); if (e.isSidechain) continue;
  if (e.subtype === 'compact_boundary') compactions++;
  if (e.type === 'assistant') {
    const u = e.message.usage, id = e.requestId ?? e.uuid; if (u) req[id] = { at, ctx: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), out: Math.max(u.output_tokens, req[id]?.out ?? 0) };
    for (const b of e.message.content) if (b.type === 'tool_use') { const c = { i: calls.length, tool: b.name, at, cmd: b.input.command ?? b.input.file_path ?? b.input.pattern ?? b.input.skill ?? b.input.description ?? '', edit: JSON.stringify(b.input).length, ctx: req[id]?.ctx ?? 0 }; calls.push(c); byId[b.id] = c; }
  } else if (e.type === 'user' && Array.isArray(e.message?.content)) for (const b of e.message.content) if (b.type === 'tool_result' && byId[b.tool_use_id]) { const c = byId[b.tool_use_id], s = text(b.content); c.ms = at - c.at; c.out = Math.round(s.length / 4); c.err = Boolean(b.is_error); if (c.err) c.why = s.slice(0, 300); }
}
const before = calls.filter((c) => c.at <= end), names = changed.map((f) => f.split('/').at(-1));
const edits = (c) => (/^(Edit|Write|MultiEdit)$/.test(c.tool) ? changed.some((f) => c.cmd.endsWith(f)) : c.tool === 'Bash' && /sed -i|write_text|\.write\(|writeFileSync|cat >|tee |git apply|patch |perl -pi/.test(c.cmd) && names.some((n) => c.cmd.includes(n)));
const edit = before.find(edits), upTo = edit ? before.filter((c) => c.at < edit.at) : before;
const opened = new Set(); for (const c of before) { if (c.tool === 'Read') opened.add(c.cmd.replace(/^.*\/intafaced\//, '')); else if (c.tool === 'Bash' && !/^\s*(git (add|commit)|grep|rg)/.test(c.cmd)) for (const m of c.cmd.matchAll(/[\w@.\/-]+\.(?:tsx?|mjs|js|md|json|rs|css|ya?ml|sh|toml)\b/g)) { const p = m[0].replace(/^.*\/intafaced\//, ''); if (/\b(cat|sed -n|head|tail|less|awk)\b/.test(c.cmd) && existsSync(p) && statSync(p).isFile()) opened.add(p); } }
const KIND = { typecheck: /typecheck|tsc\b|tsrs|tsgo/, test: /vitest|node --test|pnpm (?:-[\w]+ \S+ )*test\b|turbo run test|cargo test/, lint: /oxlint|eslint|lint-ratchet|pnpm lint/, format: /prettier/, build: /turbo (?:run )?build|pnpm .*\bbuild\b|vite build/, stack: /local:stack|playwright/, install: /pnpm (?:i|install)\b/, commit: /git commit/, push: /git push/, check: /pnpm (?:run )?check\b|tooling\/check/ };
const runs = Object.fromEntries(Object.entries(KIND).map(([k, re]) => { const l = before.filter((c) => c.tool === 'Bash' && re.test(c.cmd)); return [k, { n: l.length, s: Math.round(l.reduce((s, c) => s + (c.ms ?? 0), 0) / 1000), failed: l.filter((c) => c.err).length }]; }));
const busy = []; for (const c of before) if (c.ms) busy.push([c.at, Math.min(end, c.at + c.ms)]); busy.sort((x, y) => x[0] - y[0]); let tool = 0, till = t0; for (const [s, e] of busy) { if (e > till) { tool += e - Math.max(s, till); till = e; } }
const rs = Object.values(req).filter((r) => r.at <= end);
console.log(JSON.stringify({ run: readFileSync(`${D}/run`, 'utf8').trim(), minutes: +((end - t0) / 60000).toFixed(2), opened: Boolean(pr), toolMinutes: +(tool / 60000).toFixed(2), modelMinutes: +((end - t0 - tool) / 60000).toFixed(2), toFirstEdit: edit ? +((edit.at - t0) / 60000).toFixed(2) : null, turns: rs.length, calls: before.length, callsBeforeEdit: upTo.length, standing: rs[0]?.ctx, ctxAtEdit: edit?.ctx, readBeforeEdit: edit ? edit.ctx - (rs[0]?.ctx ?? 0) : null, ctxEnd: rs.at(-1)?.ctx, outTokens: rs.reduce((s, r) => s + r.out, 0), filesOpened: opened.size, files: [...opened], changed, runs, compactions, agents: before.filter((c) => /^(Task|Agent)$/.test(c.tool)).length, skills: before.filter((c) => c.tool === 'Skill').map((c) => c.cmd), timeline: before.map((c) => ({ t: Math.round((c.at - t0) / 1000), s: Math.round((c.ms ?? 0) / 1000), tool: c.tool, out: c.out, err: c.err || undefined, why: c.why, cmd: c.cmd.slice(0, 700) })) }, null, 1));
