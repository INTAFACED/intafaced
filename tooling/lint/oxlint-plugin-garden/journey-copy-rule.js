import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'apps/customer/tests/real-app/';
const SPEC = /(?:^|\/)(apps\/customer\/tests\/real-app\/[^/]+\.pw\.mjs)$/u;
const START = /^(export\s+)?(?:(?:async\s+)?function\*?\s+([\w$]+)\s*\(|const\s+([\w$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{\s*$)/u;

const blankComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//gu, (m) => m.replace(/[^\n]/gu, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/gu, '$1');

function topFunctions(text) {
  const lines = blankComments(text).split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = START.exec(lines[i]);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && !lines[j].startsWith('}') && !START.test(lines[j])) j++;
    if (j >= lines.length || !lines[j].startsWith('}')) continue;
    const key = lines
      .slice(i, j + 1)
      .join('\n')
      .replace(/^export\s+/u, '')
      .replace(/\s+/gu, ' ')
      .trim();
    out.push({ name: m[2] ?? m[3], exported: !!m[1], line: i + 1, key });
    i = j;
  }
  return out;
}

const indexes = new Map();
function indexOf(root) {
  let index = indexes.get(root);
  if (index) return index;
  index = new Map();
  let names = [];
  try {
    names = readdirSync(join(root, DIR)).filter((f) => f.endsWith('.mjs'));
  } catch {
    names = [];
  }
  for (const f of names) {
    let text;
    try {
      text = readFileSync(join(root, DIR, f), 'utf8');
    } catch {
      continue;
    }
    const helper = !/\.(?:pw|test|spec|config)\.mjs$/u.test(f);
    for (const fn of topFunctions(text)) {
      const list = index.get(fn.key) ?? [];
      list.push({ file: f, name: fn.name, exported: fn.exported, helper });
      index.set(fn.key, list);
    }
  }
  indexes.set(root, index);
  return index;
}

const noCopiedJourneyFunction = {
  meta: {
    type: 'problem',
    docs: { description: 'A journey spec imports a shared function; it never copies one from another journey file.' },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    const m = SPEC.exec(file);
    if (!m) return {};
    const rel = m[1];
    const own = rel.slice(DIR.length);
    const root = process.env.GARDEN_TREE || file.slice(0, file.length - rel.length) || '.';
    return {
      Program(node) {
        const text = context.sourceCode?.text ?? context.getSourceCode().text;
        const index = indexOf(root);
        for (const fn of topFunctions(text)) {
          const others = (index.get(fn.key) ?? []).filter((o) => o.file !== own);
          if (!others.length) continue;
          const shared = others.find((o) => o.helper && o.exported);
          const fix = shared
            ? `import { ${shared.name} } from './${shared.file}' instead`
            : `move it into a journey helper module in ${DIR} (export it there, beside the helpers this folder already has) and ` +
              'import it here; a proven file that already holds a copy keeps it until it is rewritten for another reason';
          const where = others
            .slice(0, 3)
            .map((o) => `${o.file} (${o.name})`)
            .join(', ');
          const more = others.length > 3 ? ` and ${others.length - 3} more` : '';
          context.report({
            node,
            loc: { start: { line: fn.line, column: 0 }, end: { line: fn.line, column: 1 } },
            message: `\`${fn.name}\` is a copy of a function in ${where}${more}: ${fix}`,
          });
        }
      },
    };
  },
};

export const journeyCopyRules = { 'no-copied-journey-function': noCopiedJourneyFunction };
