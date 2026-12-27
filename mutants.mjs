// Every place where one of these faults can be planted, and an even pick of them: node mutants.mjs <how many> [n: plant it]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const S = 'services/svc-identity/';
const files = execFileSync('git', ['ls-files', S + 'src', S + 'drizzle'], { encoding: 'utf8' }).split('\n').filter((f) => /\.(ts|sql)$/.test(f) && !/test|\.down\./.test(f));
const FAULTS = [
  ['a refusal gone', /^( *)throw new (?=\w*Error\()/gm, '$1void new ', /src\/(?:auth|account|closure|kyc)\/.*\.ts$/],
  ['a refusal gone', /^( *)throw new (?=\w*Error\()/gm, '$1void new ', /src\/(?:controls|orgs|staff|sub-accounts|rank|waitlist|affiliates|agents|social|profile|preferences)\/.*\.ts$/],
  ['a write gone', /^( *)await (?=(?:tx|sql|this\.sql|q)`\s*(?:INSERT|UPDATE|DELETE))/gm, '$1if (Date.now() < 0) await ', /\.ts$/],
];
const perKind = FAULTS.map(([what, re, by, where]) => files.filter((f) => where.test(f)).flatMap((f) => {
  const text = readFileSync(f, 'utf8');
  return [...text.matchAll(re)].map((m) => ({ what, f, at: m.index, was: m[0], by, line: text.slice(0, m.index).split('\n').length }));
}));
const want = Number(process.argv[2]);
const picked = perKind.flatMap((list) => { const n = Math.min(list.length, Math.ceil(want / FAULTS.length)); return Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]); });
if (process.argv[3] === undefined) { console.log(perKind.map((l, i) => FAULTS[i][0] + ' ' + l.length).join(', ')); picked.forEach((m, i) => console.log(i, m.what, m.f.replace(S, '') + ':' + m.line, m.was.trim().slice(0, 70).replace(/\n/g, ' '))); }
else { const m = picked[Number(process.argv[3])]; const t = readFileSync(m.f, 'utf8'); writeFileSync(m.f, t.slice(0, m.at) + m.by.replace('$1', /^ */.exec(m.was)[0]) + t.slice(m.at + m.was.length)); console.log(`FAULT ${process.argv[3]} ${m.what}: ${m.f.replace(S, '')}:${m.line} ${readFileSync(m.f, 'utf8').split('\n')[m.line - 1].trim().slice(0, 90)}`); }
