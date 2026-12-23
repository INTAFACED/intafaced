import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import prettier from 'prettier';
import { isEntry } from '../../../tooling/scripts/is-entry.mjs';

const RECORD = /^export const ([A-Z][A-Z0-9_]*) = defineProcedure\(/gm;
// A value made of records, in any form: a list, a typed or frozen one, a group with keys. `RECORD.input` is not the record.
const HOLDER = /^(?:export )?const (\w+)\b(?!.*= defineProcedure\()([\s\S]*?);$/gm;
const MEMBER = /\b[A-Z][A-Z0-9_]+\b(?!\.\w)/g;
const WHOLE_FILE = /import \* as \w+ from '@intafaced\/[\w-]+\/([\w-]+)'/g;

function sourceOf(dir, ending) {
  if (!existsSync(dir)) return '';
  const files = readdirSync(dir, { recursive: true }).filter((file) => file.endsWith(ending) && !file.endsWith('.test.ts'));
  return files.map((file) => readFileSync(join(dir, file), 'utf8')).join('\n');
}

// A TypeScript server names the record it mounts, or a value that holds it, or imports its whole file. A Rust server holds
// the record's address.
function withoutDoor(found, texts, root) {
  const holders = new Map();
  for (const [, holder, members] of texts.flatMap((text) => [...text.matchAll(HOLDER)]))
    for (const name of members.match(MEMBER) ?? []) if (name !== holder) holders.set(name, [...(holders.get(name) ?? []), holder]);
  const servers = new Map();
  const serverOf = (service) => {
    if (!servers.has(service)) {
      const text = sourceOf(join(root, 'services', service, 'src'), '.ts');
      const files = [...text.matchAll(WHOLE_FILE)].map(([, file]) => `./${file}.js`);
      servers.set(service, { names: new Set(text.match(/\w+/g)), files, rust: sourceOf(join(root, 'crates', service, 'src'), '.rs') });
    }
    return servers.get(service);
  };
  const isNamed = (names, name, seen = new Set()) =>
    names.has(name) || (!seen.has(name) && (holders.get(name) ?? []).some((holder) => isNamed(names, holder, seen.add(name))));
  return found.filter(({ name, module, services, path }) => {
    const doors = services.map(serverOf);
    return doors.length > 0 && !doors.some((s) => isNamed(s.names, name) || s.files.includes(module) || s.rust.includes(`"${path}"`));
  });
}

export async function registrySource(packageDir, exportName, procedureModule) {
  const src = join(packageDir, 'src');
  const found = [];
  const texts = [];
  for (const file of readdirSync(src).sort()) {
    if (!file.endsWith('.ts') || file.endsWith('.d.ts') || file.endsWith('.test.ts') || file === 'procedure-registry.ts') continue;
    const text = readFileSync(join(src, file), 'utf8');
    texts.push(text);
    for (const match of text.matchAll(RECORD)) {
      const own = text.slice(match.index).split(/^\}\);/m, 1)[0];
      const said = (pattern) => own.match(pattern) ?? text.match(pattern) ?? [];
      found.push({
        name: match[1],
        module: `./${file.replace(/\.ts$/, '.js')}`,
        services: said(/(?<=\bservice: ')svc-[a-z0-9-]+(?=')/g),
        path: said(/(?<=\bpath: ')[^']+(?=')/)[0],
      });
    }
  }
  const names = found.map((f) => f.name);
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  if (twice.length > 0) throw new Error(`two records share a constant name: ${twice.join(', ')}`);
  const dead = withoutDoor(found, texts, join(packageDir, '..', '..'));
  if (dead.length > 0)
    throw new Error(`no server has a door for these records; mount them or delete them: ${dead.map((f) => f.name).join(', ')}`);
  const byModule = new Map();
  for (const f of found) byModule.set(f.module, [...(byModule.get(f.module) ?? []), f.name]);
  const modKey = (module) =>
    module
      .replace(/^\.\//, '')
      .replace(/\.js$/, '')
      .replace(/[^A-Za-z0-9]/g, '_');
  const modName = (module) => `m_${modKey(module)}`;
  const partName = (module) => `part_${modKey(module)}`;
  const imports = [...byModule.keys()].map((module) => `import * as ${modName(module)} from '${module}';`);
  const text = [
    '// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.',
    imports.join('\n'),
    '',
    `import type { ProcedureRecord } from '${procedureModule}';`,
    '',
    [...byModule]
      .map(([module, list]) => {
        const m = modName(module);
        return `const ${partName(module)}: readonly ProcedureRecord[] = [${list.map((n) => `${m}.${n}`).join(', ')}];`;
      })
      .join('\n\n'),
    '',
    '/** Every call recorded in this package. */',
    `export const ${exportName}: readonly ProcedureRecord[] = [`,
    ...[...byModule.keys()].map((module) => `  ...${partName(module)},`),
    '];',
    '',
  ].join('\n');
  const target = join(packageDir, 'src', 'procedure-registry.ts');
  return prettier.format(text, { ...(await prettier.resolveConfig(target)), filepath: target });
}

if (isEntry(import.meta.url)) {
  const [packageDir, exportName, procedureModule, flag] = process.argv.slice(2);
  const target = join(packageDir, 'src', 'procedure-registry.ts');
  const want = await registrySource(packageDir, exportName, procedureModule);
  if (flag === '--check') {
    if (readFileSync(target, 'utf8') !== want) {
      console.error(`${target} is stale: run \`procedures:write\` in that package`);
      process.exit(1);
    }
  } else {
    writeFileSync(target, want);
  }
}
