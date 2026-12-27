// Every place where one of these faults can be planted, and an even pick of them: node mutants.mjs <how many> [n: plant it]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const S = 'services/svc-identity/';
const files = execFileSync('git', ['ls-files', S + 'src', S + 'drizzle'], { encoding: 'utf8' }).split('\n').filter((f) => /\.(ts|sql)$/.test(f) && !/test|\.down\./.test(f));
const FAULTS = [
  ['a row lock gone', /\s+FOR UPDATE(?: SKIP LOCKED)?(?=\s*[`$\n])/g, ' ', /\.ts$/],
  ['a revoked one counts', /AND (?:k\.)?revoked = false/g, '', /\.ts$/],
  ['an expired one counts', /AND expires_at > (?:now\(\)|clock_timestamp\(\))/g, '', /\.ts$/],
  ['any secret fits', /timingSafeEqual\([^()]*(?:\([^()]*\)[^()]*)*\)/g, 'true', /\.ts$/],
  ['the account state is not asked', /if \((?:user\.)?status !== 'active'\)/g, 'if (false)', /\.ts$/],
  ['somebody else\'s row', /AND user_id = \$\{[^}]+\}/g, '', /\.ts$/],
  ['history can be changed', /CREATE TRIGGER \w+ BEFORE [^;]+;/g, '', /\.sql$/],
  ['twice is possible', /CREATE UNIQUE INDEX/g, 'CREATE INDEX', /\.sql$/],
  ['twice is possible', /ALTER TABLE ONLY identity\.\w+\n\s+ADD CONSTRAINT \w+ UNIQUE [^;]+;/g, '', /\.sql$/],
];
const perKind = FAULTS.map(([what, re, by, where]) => files.filter((f) => where.test(f)).flatMap((f) => {
  const text = readFileSync(f, 'utf8');
  return [...text.matchAll(re)].map((m) => ({ what, f, at: m.index, was: m[0], by, line: text.slice(0, m.index).split('\n').length }));
}));
const want = Number(process.argv[2]);
const picked = perKind.flatMap((list) => { const n = Math.min(list.length, Math.ceil(want / FAULTS.length)); return Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]); });
if (process.argv[3] === undefined) { console.log(perKind.map((l, i) => FAULTS[i][0] + ' ' + l.length).join(', ')); picked.forEach((m, i) => console.log(i, m.what, m.f.replace(S, '') + ':' + m.line, m.was.trim().slice(0, 70).replace(/\n/g, ' '))); }
else { const m = picked[Number(process.argv[3])]; const t = readFileSync(m.f, 'utf8'); writeFileSync(m.f, t.slice(0, m.at) + m.by + t.slice(m.at + m.was.length)); console.log(`FAULT ${process.argv[3]} ${m.what}: ${m.f.replace(S, '')}:${m.line} ${m.was.trim().slice(0, 60).replace(/\n/g, ' ')}`); }
