
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
const W = process.argv[2], P = process.argv[3];
const git = (a) => spawnSync('git', ['-C', W, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
const base = process.argv[4];
const gone = new Set(git(['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=D', base]).split('\n').filter(Boolean));
// (a) files left with no case
let empty = 0;
for (const f of git(['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=M', base]).split('\n').filter((x) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(x) && /^(apps|services|packages|sdks|sites|plugins)\//.test(x))) {
  if (!/\b(it|test)([A-Z]\w*)?(\.\w+)*\s*[(\`<]|(Suite|Contract|Conformance|Cases)\s*\(/.test(readFileSync(W + '/' + f, 'utf8'))) { rmSync(W + '/' + f); gone.add(f); empty++; }
}
// (b) a deleted test file that remaining non-test code names comes back
const back = []; let edited = 0;
const hits = new Map();
for (const f of gone) {
  const name = f.split('/').pop(); const pkg = f.split('/').slice(0,2).join('/');
  const by = git(['grep', '-l', '-F', '-e', name, '--', pkg, ':!*.md', ':!*.test.*', ':!*.spec.*', ':!*.json']).split('\n').filter(Boolean);
  const code = by.filter((h) => existsSync(W + '/' + h) && readFileSync(W + '/' + h, 'utf8').split('\n').some((l) => l.includes(name) && !/^\s*(\*|\/\/|\/\*)/.test(l) && /['"\`]/.test(l)));
  let keep = false;
  for (const h of code) {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const text = readFileSync(W + '/' + h, 'utf8');
    // a done bar's list of test file names: drop the entry; any other read keeps the file
    const out = text.replace(new RegExp("^[ \\t]*['\"][^'\"\\n]*" + esc + "['\"],?[ \\t]*\\n", 'gm'), '').replace(new RegExp("(\\[[^\\]\\n]*?)['\"]" + esc + "['\"],?[ \\t]*(?=[^\\[\\n]*\\])", 'g'), '$1');
    if (out !== text && !out.includes(name)) { writeFileSync(W + '/' + h, out); edited++; } else keep = true;
  }
  if (keep) { back.push(f); hits.set(f, code[0]); }
}
for (let i = 0; i < back.length; i += 100) git(['checkout', base, '--', ...back.slice(i, i + 100)]);
git(['add', '-A']);
console.log({ empty, edited, restored: back.length, sample: [...hits].slice(0, 6) });
