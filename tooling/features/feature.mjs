#!/usr/bin/env node
// `pnpm feature "trailing stop"` prints one feature: what it is for, what it must never change, where it stands in the code now, and what shares a state with it.
// `pnpm feature <a file>` prints which features that file belongs to. `pnpm feature --check` is the gate. It needs no packages. How to write a record: docs/agents/features.md.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const NEXT = 'apps/customer/src/next';
const MAP = `${NEXT}/feature-map.ts`;
const WAITING = 'tooling/features/undescribed.json';
export const MOST_WORDS = 80;
const GUIDE = 'docs/agents/features.md';

const LISTS = ['panels', 'desks', 'rooms', 'keys', 'does'];
const WORDS = ['name', 'for', 'note'];
const ARRAYS = ['called', 'never', 'reads', 'changes', ...LISTS, 'code', 'marks', 'proof'];

/** Where a person meets it on each size, or exactly this sentence. */
const NOT_ON = { desktop: 'not on the desktop', phone: 'not on the phone' };

export const plain = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const wordsIn = (text) => text.split(/\s+/).filter(Boolean).length;
export const wordsOf = (f) => wordsIn([f.for, ...(f.never ?? []), f.note ?? ''].join(' '));

// ---------------------------------------------------------------- what the code lists by itself

/** The text between the bracket that opens after `from` and the one that closes it. */
export function block(text, from) {
  const at = text.indexOf(from);
  if (at < 0) return null;
  const open = text.slice(at + from.length).search(/[[{]/);
  if (open < 0) return null;
  let deep = 0;
  const start = at + from.length + open;
  for (let i = start; i < text.length; i++) {
    if ('[{('.includes(text[i])) deep++;
    else if (']})'.includes(text[i]) && --deep === 0) return text.slice(start + 1, i);
  }
  return null;
}
const all = (text, re) => [...(text ?? '').matchAll(re)].map((m) => m[1] ?? m[2]);

/** Each list the gate holds: where it stands, how it is read, and how few of them mean that the reading broke. */
export function listsOf(read, files) {
  const plugs = files.filter(
    (f) => f === `${NEXT}/plug.ts` || (f.startsWith(`${NEXT}/plug/`) && f.endsWith('.ts') && !/\.(test|feature)\.ts$/.test(f)),
  );
  return {
    panels: {
      one: 'panel',
      least: 15,
      from: `${NEXT}/ui/desk/boxes/kinds.ts`,
      has: all(block(read(`${NEXT}/ui/desk/boxes/kinds.ts`), 'KINDS ='), /^\s*(\w+): kind\(/gm),
    },
    desks: {
      one: 'desk',
      least: 8,
      from: `${NEXT}/ui/desk/boxes/desks.ts`,
      has: all(read(`${NEXT}/ui/desk/boxes/desks.ts`), /^\s*(\w+): \{ name: '/gm),
    },
    rooms: {
      one: 'room',
      least: 15,
      from: `${NEXT}/base/house.ts and live/rooms/index.ts`,
      has: [
        ...all(block(read(`${NEXT}/base/house.ts`), 'PLACES ='), /'(\w[\w-]*)'/g),
        ...all(read(`${NEXT}/live/rooms/index.ts`), /^\s*name: '([\w-]+)'/gm).map((name) => `my/${name}`),
      ],
    },
    keys: {
      one: 'key',
      least: 10,
      from: `${NEXT}/ui/desk/shortcuts.ts`,
      has: all(block(read(`${NEXT}/ui/desk/shortcuts.ts`), 'string> ='), /^\s*(?:'([^']+)'|(\w+)):/gm),
    },
    does: {
      one: 'action',
      least: 80,
      from: `${NEXT}/plug.ts and plug/`,
      has: [
        ...new Set(
          plugs.flatMap((f) =>
            all(read(f), /\bdo: '([^']+)'/g).map((it) => `${f.slice(NEXT.length + 1).replace(/^plug\/|\.ts$/g, '')}:${it}`),
          ),
        ),
      ],
    },
  };
}

/** The pages of the manual, each with the features it explains to a person. */
export const manualOf = (read, files) =>
  files
    .filter((f) => f.startsWith(`${NEXT}/manual/pages/`) && f.endsWith('.ts'))
    .map((path) => {
      const text = read(path);
      return { path, id: /^  id: '([\w-]+)'/m.exec(text)?.[1], about: all(block(text, '\n  about: '), /'([^']+)'|"([^"]+)"/g) };
    });
/** What a change of this feature may make untrue, for a person who reads it. */
const explained = ({ pages }, f) =>
  pages.filter((one) => one.about.includes(f.name)).map((one) => `/manual/${one.id} in ${short(one.path)}`);

// ---------------------------------------------------------------- reading the repository

export async function load(root = HERE) {
  const git = (args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // Also what isn't committed yet, and nothing that was deleted.
  const gone = new Set(git(['ls-files', '-d']).split('\n'));
  const files = git(['ls-files', '-co', '--exclude-standard', '--deduplicate', '--', 'apps/customer/src/next', ':(glob)**/*.feature.ts'])
    .split('\n')
    .filter((f) => f && !gone.has(f));
  const exists = (path) => existsSync(join(root, path));
  const kept = new Map();
  const read = (path) => {
    if (!kept.has(path)) kept.set(path, existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : '');
    return kept.get(path);
  };
  const warned = process.emitWarning;
  process.emitWarning = () => {};
  const { STATES, WAYS_IN } = await import(pathToFileURL(join(root, MAP)).href);
  const features = [];
  for (const path of files.filter((f) => f.endsWith('.feature.ts')).sort()) {
    // As text, because a package without `"type": "module"` would make Node read the file as CommonJS.
    const js = stripTypeScriptTypes(readFileSync(join(root, path), 'utf8'));
    const it = (
      await import(`data:text/javascript,${encodeURIComponent(js)}`).catch((e) => {
        throw new Error(`${path} can't be read: ${e.message}`);
      })
    ).default;
    features.push({ path, ...(it && typeof it === 'object' ? it : {}) });
  }
  process.emitWarning = warned;
  const code = [
    ':(glob)**/*.ts',
    ':(glob)**/*.tsx',
    ':(glob)**/*.js',
    ':(glob)**/*.mjs',
    ':(glob)**/*.rs',
    ':(exclude,glob)**/*.feature.ts',
    `:(exclude)${MAP}`,
  ];
  /** One pass of git over the code: which of these exact names stands in which file. */
  const search = (names, more) => {
    if (!names.length) return [];
    try {
      return git(['grep', '--untracked', '-I', '-o', '-F', ...more, ...names.flatMap((n) => ['-e', n]), '--', ...code])
        .split('\n')
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]);
    } catch (e) {
      if (e.status === 1) return [];
      throw e;
    }
  };
  const asked = new Map();
  const grep = (names, more = []) => {
    const key = JSON.stringify([names, more]);
    if (!asked.has(key)) asked.set(key, search(names, more));
    return asked.get(key);
  };
  return {
    root,
    exists,
    isFile: (path) => exists(path) && statSync(join(root, path)).isFile(),
    git,
    grep,
    files,
    read,
    features,
    states: STATES,
    waysIn: WAYS_IN,
    lists: listsOf(read, files),
    pages: manualOf(read, files),
    // A retired service keeps its folder for its migrations, without `src`.
    services: ['services', 'crates'].flatMap((d) =>
      readdirSync(join(root, d))
        .filter((s) => s.startsWith('svc-') && exists(`${d}/${s}/src`))
        .map((s) => `${d}/${s}`),
    ),
    waiting: JSON.parse(read(WAITING) || '{}'),
  };
}

/** A place in a way in: its file, and what that file has to say about the new thing. */
const both = (it) => (typeof it === 'string' ? [it, ''] : it);
const places = (world, { touches, found }) => [
  ...touches.map(both).map(([ref, why]) => `  ${ref.replace(`${NEXT}/`, '')}${why ? `: ${why}` : ''}`),
  ...(found ? [`  ${found[1]}: ${holding(world, found[0]).join(', ')}`] : []),
];
/** The services' files that hold these words, without their tests. */
const holding = ({ grep }, words) =>
  [...new Set(grep([words]).map(([path]) => path))].filter((p) => /^(services|crates)\//.test(p) && !TESTS.test(p));

/** Null when the reference stands, else what is wrong with it. */
export function wrongRef({ root, exists, read }, ref) {
  const [path, name] = String(ref).split('#');
  if (!path || path.startsWith('/') || path.includes('..')) return `${ref} isn’t a path from the root of the repository`;
  if (!exists(path)) return `${path} is gone`;
  if (name === undefined) return null;
  if (statSync(join(root, path)).isDirectory()) return `${path} is a folder, so it has no #${name}`;
  return new RegExp(`(?<![\\w$])${name.replace(/[$.*+?^()[\]{}|\\]/g, '\\$&')}(?![\\w$])`).test(read(path))
    ? null
    : `${path} has no ${name} any more`;
}

// ---------------------------------------------------------------- the gate

const TESTS = /\.(test|spec)\.\w+$|\.pw\.mjs$|\/tests?\/|_db\.rs$|\.testkit\.ts$/;

/** What is wrong with where a record says it lives. A file that both draw may stand at both. */
function wrongOn(world, { on, ...f }) {
  if (
    !on ||
    typeof on !== 'object' ||
    Object.keys(on).sort().join() !== 'desktop,phone' ||
    Object.values(on).some((x) => typeof x !== 'string')
  )
    return [
      `it has to say where it lives: on: { desktop: '<path>' or '${NOT_ON.desktop}', phone: '<path>' or '${NOT_ON.phone}' } (${GUIDE})`,
    ];
  return Object.entries(NOT_ON).flatMap(([size, not]) => {
    const areas = size === 'phone' ? ['Phone'] : ['Desk', 'Rest of the desktop'];
    if (on[size] === not) {
      const stands = screensIn(world, f, areas)[0];
      return stands ? [`it says "${not}", and ${stands} is a screen there`] : [];
    }
    const bad = wrongRef(world, on[size]);
    if (bad) return [`${bad}. Name the ${size}’s file, or say "${not}"`];
    return size === 'phone' && /\/ui\/desk\/|\/laptop\.tsx/.test(on.phone) ? [`${on.phone} is a file of the big screen`] : [];
  });
}

export function check(world) {
  const { features, states, waysIn, lists, waiting, git, grep } = world,
    seen = new Set(grep([...new Set(features.flatMap((f) => (Array.isArray(f.marks) ? f.marks : [])))]).map(([, mark]) => mark)),
    wrong = [],
    say = (path, words) => wrong.push(`${path}: ${words}`),
    held = Object.fromEntries(LISTS.map((l) => [l, new Set()]));

  for (const f of features) {
    for (const key of Object.keys(f)) if (![...WORDS, ...ARRAYS, 'on', 'path'].includes(key)) say(f.path, `nobody reads "${key}"`);
    for (const key of WORDS) if (key in f && (typeof f[key] !== 'string' || !f[key].trim())) say(f.path, `"${key}" has to be a sentence`);
    for (const key of ARRAYS)
      if (key in f && (!Array.isArray(f[key]) || f[key].some((x) => typeof x !== 'string' || !x.trim())))
        say(f.path, `"${key}" has to be a list of words`);
    const lacks = ['name', 'for', 'never', 'code', 'proof'].filter((key) => !f[key]?.length);
    if (lacks.length) {
      say(f.path, `it lacks ${lacks.join(', ')}`);
      continue;
    }
    if (wordsOf(f) > MOST_WORDS)
      say(f.path, `${wordsOf(f)} words in for, never and note. ${MOST_WORDS} at most: say only what the code can’t`);
    // Two may share a word to ask with: the command then shows both. A name belongs to one, or something is built twice.
    const twin = features.find((o) => o !== f && [o.name, ...(o.called ?? [])].map(plain).includes(plain(f.name ?? '')));
    if (twin) say(f.path, `"${f.name}" is what ${twin.path} is called already. Is it the same feature?`);
    for (const s of [...(f.reads ?? []), ...(f.changes ?? [])])
      if (!(s in states)) say(f.path, `there is no state "${s}". The states stand in ${MAP}`);
    for (const ref of [...f.code, ...f.proof]) {
      const bad = wrongRef(world, ref);
      if (bad)
        say(f.path, `${bad}. ${f.proof.includes(ref) ? 'Name the test that guards it now, or write one' : 'Name where it lives now'}`);
    }
    for (const words of wrongOn(world, f)) say(f.path, words);
    for (const ref of f.proof) if (!TESTS.test(ref.split('#')[0])) say(f.path, `${ref} is no test and no walk, so it proves nothing`);
    for (const mark of f.marks ?? []) if (!seen.has(mark)) say(f.path, `the code has no "${mark}" any more`);
    for (const l of LISTS)
      for (const it of f[l] ?? []) {
        if (lists[l].has.includes(it)) held[l].add(it);
        else say(f.path, `there is no ${lists[l].one} "${it}" any more in ${lists[l].from}`);
      }
  }

  for (const [name, { places }] of Object.entries(states))
    for (const ref of places) if (wrongRef(world, ref)) say(MAP, `${name}: ${wrongRef(world, ref)}`);
  for (const [name, { touches, found }] of Object.entries(waysIn)) {
    if (found && holding(world, found[0]).length < 3)
      say(MAP, `${name}: hardly any service holds "${found[0]}" any more, so nobody sees them all`);
    for (const [ref] of touches.map(both)) if (wrongRef(world, ref)) say(MAP, `${name}: ${wrongRef(world, ref)}`);
  }

  for (const l of LISTS) {
    const { one, least, from, has } = lists[l],
      wait = new Set(waiting[l] ?? []);
    if (has.length < least) say(from, `only ${has.length} ${l} could be read there. Repair listsOf in tooling/features/feature.mjs`);
    for (const it of has) {
      if (held[l].has(it) || wait.has(it)) continue;
      say(
        from,
        `the ${one} "${it}" has no record. Is it part of a feature that has one? Then add ${l}: ['${it}'] there (\`pnpm feature "<its name>"\` finds it). ` +
          `Else write <name>.feature.ts beside its code: for, never, reads, changes, on, code, proof, ${MOST_WORDS} words at most (${GUIDE})`,
      );
    }
    for (const it of wait)
      if (held[l].has(it) || !has.includes(it))
        say(WAITING, `the ${one} "${it}" ${held[l].has(it) ? 'has a record now' : 'is gone'}, so take it off`);
  }

  for (const service of world.services)
    if (!features.some((f) => f.code?.some((ref) => ref.startsWith(`${service}/`))))
      say(
        service,
        `no record names it. Add where it starts to the \`code\` of the feature it serves, or write ${service}/<name>.feature.ts (${GUIDE})`,
      );

  if (!world.pages.length)
    say(`${NEXT}/manual/pages`, 'no page of the manual could be read there. Repair manualOf in tooling/features/feature.mjs');
  for (const { path, id, about } of world.pages) {
    if (!id || !about.length) say(path, 'it has to say its id and the features it is about');
    for (const name of about)
      if (!features.some((f) => f.name === name))
        say(path, `there is no feature "${name}" any more. Name the one it explains now, or take the page away`);
  }

  // A record or the map in the app would be downloaded by everybody.
  let importers = '';
  try {
    importers = git([
      'grep',
      '--untracked',
      '-lE',
      `(from|import) *[(]? *['"][^'"]*([.]feature|/feature-map)([.]ts)?['"]`,
      '--',
      'apps',
      ':(exclude,glob)**/*.feature.ts',
      `:(exclude)${NEXT}/feature.ts`,
    ]);
  } catch (e) {
    if (e.status !== 1) throw e;
  }
  for (const p of importers.split('\n').filter(Boolean)) say(p, 'it imports a record, so everybody who opens the app would download it');
  return wrong;
}

// ---------------------------------------------------------------- the answer

/** Where in the app a file stands, the first that fits. */
const AREAS = [
  ['Tests', TESTS],
  ['Desk', /\/next\/ui\/desk\/(?!Commands|Answer)/],
  ['Search', /\/next\/(base\/command|live\/say)\/|\/ui\/glass\/stage-ask\.ts|\/ui\/desk\/(Commands|Answer)|\/ui\/room-command/],
  ['Phone', /\/next\/ui\/phone|\/phone[^/]*\.tsx?$|^apps\/mobile\//],
  ['Rest of the desktop', /\/next\/(ui|get-paid|pay-page|frame|enter|public)\//],
  ['What the app reads and does', /\/next\//],
  ['Shared sums and calls', /^(packages|apps\/customer\/src)\//],
  ['Other apps', /^apps\//],
  ['Services', /^(services|crates)\//],
];
const areaOf = (path) => AREAS.find(([, re]) => re.test(path))?.[0] ?? null;
const short = (path) => path.replace(`${NEXT}/`, '');

export function standsIn({ grep }, marks) {
  const by = new Map(AREAS.map(([name]) => [name, []]));
  for (const p of new Set(grep(marks).map(([path]) => path))) if (areaOf(p)) by.get(areaOf(p)).push(p);
  return by;
}

const SCREENS = ['Desk', 'Search', 'Phone', 'Rest of the desktop'];
/** Its files and its exact names in these parts of the app. */
function screensIn(world, f, areas) {
  const files = [...(f.code ?? []).map((x) => x.replace(/#.*$/, '')), ...[...standsIn(world, f.marks ?? [])].flatMap(([, paths]) => paths)];
  return files.filter((x) => areas.includes(areaOf(x)));
}
/** Where a person meets it: what the record lists there, its files on a screen, and its exact names there. None of them: the part that exists has no screen. */
export const screensOf = (world, f) => [...LISTS.flatMap((l) => f[l] ?? []), ...screensIn(world, f, SCREENS)];

/** Words that say nothing about which feature is meant. */
const EMPTY = new Set('a an the my of on in to for and or with new add at by it is how do all'.split(' '));
const stem = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const stems = (text) => plain(text).split(' ').map(stem);
const meant = (text) => stems(text).filter((w) => w && !EMPTY.has(w));

/** Its name or another name of it; else every word in one of its names; else every word somewhere in the record. */
export function find({ features }, asked, onlyNames = false) {
  const size = / on (the|my) (phone|mobile|desk|desktop|computer)\W*$/i;
  // Every record says where it is on both, so the question is the feature.
  if (size.test(asked)) return find({ features }, asked.replace(size, ''), onlyNames);
  const q = stems(asked).join(' '),
    said = (f) => [f.name, ...(f.called ?? [])].map(stems);
  const whole = features.filter((f) => said(f).some((name) => name.join(' ') === q));
  if (whole.length) return whole;
  const words = meant(asked),
    all = (has) => words.length > 0 && words.every((w) => has.some((x) => x === w || (w.length > 3 && x.startsWith(w))));
  const near = features.filter((f) => said(f).some(all));
  if (near.length) return near;
  if (onlyNames) return [];
  return features.filter((f) => all([f.name, ...(f.called ?? []), ...LISTS.flatMap((l) => f[l] ?? []), f.for].flatMap(stems)));
}

/** Words of a question or a sentence that say nothing about its subject. Only for a guess: a name may hold them. */
const ASKING = new Set(
  'what when where which who whose why while there their they them my our we you your i me this that these those be been are was were am has have had can could should would will does did if so no not but from as than then somebody someone something person people'
    .split(' ')
    .flatMap(stems),
);
/** What a question is about: each word once, however often it was said. */
const subject = (asked) => [...new Set(meant(asked))].filter((w) => !ASKING.has(w));

/** A whole name inside a sentence beats a stray rare word. One-word names still need the other clues. */
export function nearest({ features }, asked) {
  const words = subject(asked),
    sentence = ` ${stems(asked).join(' ')} `,
    named = (f) =>
      [f.name, ...(f.called ?? [])].some((name) => subject(name).length > 1 && sentence.includes(` ${stems(name).join(' ')} `)),
    held = features.map((f) => {
      const has = new Set([f.name, ...(f.called ?? []), f.for, ...(f.never ?? [])].flatMap(stems));
      return words.filter((w) => has.has(w));
    }),
    times = new Map();
  for (const w of held.flat()) times.set(w, (times.get(w) ?? 0) + 1);
  return features
    .map((f, i) => ({ f, named: named(f), words: held[i], sum: held[i].reduce((sum, w) => sum + 1 / times.get(w), 0) }))
    .filter(({ named, sum }) => named || sum >= 0.1)
    .sort((x, y) => Number(y.named) - Number(x.named) || y.sum - x.sum)
    .slice(0, 5);
}

/** Of the places a record names, the one whose path holds most of these words, else its first. Undefined when none of them stands. */
function placeFor(world, refs, words) {
  const fits = (ref) => {
    const has = new Set(stems(ref.replace(/([a-z])(?=[A-Z])/g, '$1 ')));
    return words.filter((w) => has.has(w)).length;
  };
  return (refs ?? [])
    .filter((ref) => !wrongRef(world, ref))
    .map((ref) => [ref, fits(ref)])
    .sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** For a file: the features that start in it, name it as proof, or hold their own words in it, and the shared states it works out. */
export function ofFile(world, path) {
  const at = (ref) => ref.replace(/#.*$/, ''),
    holds = (ref) => at(ref) === path || path.startsWith(`${at(ref)}/`),
    text = world.read(path);
  return {
    starts: world.features.filter((f) => f.code?.some(holds)),
    proof: world.features.filter((f) => f.proof?.some(holds)),
    words: world.features.filter((f) => !f.code?.some(holds) && f.marks?.some((m) => text.includes(m))),
    states: Object.keys(world.states).filter((s) => world.states[s].places.some(holds)),
  };
}

function fileWords(world, path) {
  const { starts, proof, words, states } = ofFile(world, path),
    out = [path],
    list = (title, items) => items.length && out.push(title, ...items.map((x) => `  ${x}`)),
    full = (f) =>
      [`${f.name}: ${f.for}`, ...f.never.map((n) => `  never: ${n}`), ...explained(world, f).map((page) => `  manual: ${page}`)].join(
        '\n  ',
      );
  list('PART OF', starts.map(full));
  list('ALSO HOLDS WORDS OF', words.map(full));
  list(
    'PROOF FOR',
    proof.map((f) => f.name),
  );
  for (const s of states) {
    const named = (key) => world.features.filter((f) => f[key]?.includes(s)).map((f) => f.name);
    out.push(
      `IT WORKS OUT ${s}: ${world.states[s].is} ${world.states[s].never ?? ''}`.trimEnd(),
      `  read by: ${named('reads').join(', ')}`,
    );
  }
  if (out.length === 1) out.push('No record names it. Ask for the feature it serves: pnpm feature "<name>"');
  return out.join('\n');
}

export function answer(world, f, sha) {
  const { features, states } = world,
    out = [],
    list = (title, items) => items?.length && out.push(title, ...items.map((x) => `  ${x}`)),
    others = (of, key) => features.filter((o) => o !== f && of.some((s) => o[key]?.includes(s)));
  out.push(`${f.name.toUpperCase()}: ${f.for}`, `  record: ${f.path}`);
  list('MUST NEVER CHANGE', f.never);
  if (f.note) list('KNOW', [f.note]);
  out.push(`ON THE DESKTOP ${short(f.on.desktop)}`, `ON THE PHONE ${short(f.on.phone)}`);
  list('START HERE', f.code);
  list('ITS PAGE IN THE MANUAL. Read it after your change, and correct what is no longer true', explained(world, f));

  const by = standsIn(world, f.marks ?? []),
    entries = LISTS.flatMap((l) => (f[l]?.length ? [`${l}: ${f[l].join(', ')}`] : []));
  out.push(`BUILT, read from the code at ${sha}`);
  if (entries.length) out.push(...entries.map((x) => `  ${x}`));
  if (f.marks?.length) {
    out.push(`  Where ${f.marks.map((m) => `"${m}"`).join(', ')} ${f.marks.length > 1 ? 'stand' : 'stands'}:`);
    for (const [area, paths] of by)
      if (paths.length)
        out.push(`  ${area}: ${paths.slice(0, 12).map(short).join(', ')}${paths.length > 12 ? ` and ${paths.length - 12} more` : ''}`);
    if (!screensOf(world, f).length)
      out.push(
        `  Nowhere in: ${[...by]
          .filter(([, paths]) => !paths.length)
          .map(([area]) => area)
          .join(', ')}`,
        '  So the part that exists has no screen. What a screen for it touches: pnpm feature --new action',
      );
  } else if (!screensOf(world, f).length)
    out.push('  No screen of the app stands in this record. Search the code for one before you build it.');

  const touched = [...new Set([...(f.changes ?? []), ...(f.reads ?? [])])];
  for (const s of touched) {
    const does = f.changes?.includes(s) ? 'CHANGES' : 'READS';
    out.push(`${does} ${s}: ${states[s].is}${states[s].never ? ` ${states[s].never}` : ''}`);
    if (does === 'CHANGES') out.push('  every place that has to agree:', ...states[s].places.map((x) => `    ${short(x)}`));
    else out.push(`  worked out in: ${states[s].places.map(short).join(', ')}`);
  }
  const after = others(f.changes ?? [], 'reads'),
    before = others(f.reads ?? [], 'changes').filter((o) => !after.includes(o));
  if (after.length) out.push(`A CHANGE HERE REACHES: ${after.map((o) => o.name).join(', ')}`);
  if (before.length) out.push(`IT FOLLOWS: ${before.map((o) => o.name).join(', ')}`);
  for (const way of Object.values(world.waysIn))
    if (way.with?.some((s) => f.changes?.includes(s)))
      out.push(`${way.is.toUpperCase()} has to agree with these too`, ...places(world, way));
  list('PROOF THAT EXISTS (whether it ran on your commit is another question: node tooling/ci/journey-run.mjs)', f.proof);
  out.push('IN A PLAN: name every file above that the change meets, with what changes there, or that it stays as it is and why.');
  return out.join('\n');
}

const wayWords = (world, name, way) =>
  [
    `${way.is.toUpperCase()} touches all of these (pnpm feature --new ${name})`,
    ...places(world, way),
    ...(way.with ? [] : ['  its own <name>.feature.ts']),
  ].join('\n');

/** A record describes the feature, but can miss the file where a detail lives. Look in the app itself.
 * BM25: repeated words count less each time, a rare word more, and long files don't win by being long. */
function relatedSource({ files, read }, asked) {
  const wanted = new Set(subject(asked).filter((w) => w.length >= 3));
  if (wanted.size < 2) return [];
  const frequency = new Map(),
    candidates = [];
  let total = 0,
    count = 0;
  for (const path of files) {
    if (!path.startsWith(`${NEXT}/`) || !/\.tsx?$/.test(path) || path.endsWith('.feature.ts') || path === `${NEXT}/laws-source.test.ts`)
      continue;
    const text = read(path).replace(/([a-z])(?=[A-Z])/g, '$1 ');
    const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    const hits = new Map();
    for (const word of words) {
      const key = stem(word);
      if (wanted.has(key)) hits.set(key, (hits.get(key) ?? 0) + 1);
    }
    for (const key of hits.keys()) frequency.set(key, (frequency.get(key) ?? 0) + 1);
    total += words.length;
    count++;
    if (hits.size >= 2) candidates.push({ path, hits, length: words.length });
  }
  return candidates
    .map(({ path, hits, length }) => {
      const weight = 1.2 * (0.25 + (0.75 * length * count) / total);
      let score = 0;
      for (const [word, n] of hits) score += (Math.log((count + 1) / (frequency.get(word) + 0.5)) * n) / (n + weight);
      return { path, score, words: [...hits.keys()] };
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, 3);
}

export function none(world, asked) {
  const { grep } = world,
    close = nearest(world, asked),
    about = subject(asked),
    words = plain(asked)
      .split(' ')
      .filter((w) => w.length > 2),
    near = [words.join('_'), words.join('-'), words.join(' '), words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('')],
    hits = near[0] ? [...new Set(grep([...new Set(near)], ['-i']).map(([path]) => path))] : [],
    related = hits.length ? [] : relatedSource(world, asked);
  return [
    `No record is called "${asked}". That does not mean it isn’t built.`,
    ...(close.length
      ? [
          'The nearest records. Only a guess from the words in brackets, so read the place before you rely on it:',
          ...close.flatMap(({ f, words: held }) => [
            `  ${f.name} (${held.join(', ')}): ${f.for}`,
            `    start: ${placeFor(world, f.code, about) ?? 'no place that exists is recorded'}`,
            `    proof: ${placeFor(world, f.proof, about) ?? 'none that exists is recorded'}`,
          ]),
        ]
      : []),
    ...(hits.length
      ? [`These files hold the words:`, ...hits.slice(0, 25).map((x) => `  ${short(x)}`)]
      : related.length
        ? [
            'No exact phrase. These app files share some words (possible leads only):',
            ...related.map(({ path, words }) => `  ${path} (${words.join(', ')})`),
          ]
        : ['No file holds the words together. Try another name for it.']),
    `All records: pnpm feature`,
  ].join('\n');
}

/** The panels and the keys for the people's guide, in the words the desk shows. */
export function guide({ features, read }) {
  const names = new Map(
      [...read(`${NEXT}/ui/desk/boxes/kinds.ts`).matchAll(/^\s*(\w+): kind\('([^']+)'/gm)].map(([, id, name]) => [id, name]),
    ),
    keys = [...block(read(`${NEXT}/ui/desk/shortcuts.ts`), 'string> =').matchAll(/^\s*(?:'([^']+)'|(\w+)): '([^']+)'/gm)];
  return [
    ...features.filter((f) => f.panels?.length).map((f) => `- **${f.panels.map((id) => names.get(id) ?? id).join(', ')}.** ${f.for}`),
    '',
    keys.map(([, quoted, bare, key]) => `**${key}** ${(quoted ?? bare).toLowerCase()}`).join(' · '),
  ].join('\n');
}

async function main(args) {
  const world = await load();
  if (args[0] === '--check') {
    const wrong = check(world);
    if (wrong.length) {
      console.error(
        `${wrong.length} thing${wrong.length > 1 ? 's' : ''} wrong with the feature records:\n\n${wrong.map((w) => `  · ${w}`).join('\n')}`,
      );
      process.exitCode = 1;
    } else {
      const left = Object.values(world.waiting).flat().length;
      console.log(
        `${world.features.length} features have a record, ${left ? `${left} listed things still wait for one` : 'and every panel, desk, room, key, action and service stands in one'}`,
      );
    }
    return;
  }
  if (args[0] === '--waiting') {
    // Only for the first day of the gate: what had no record then. The list can only get shorter.
    const has = (l, it) => world.features.some((f) => f[l]?.includes(it));
    return void console.log(
      JSON.stringify(
        Object.fromEntries(LISTS.map((l) => [l, world.lists[l].has.filter((it) => !has(l, it))]).filter(([, x]) => x.length)),
        null,
        2,
      ),
    );
  }
  const sha =
    world.git(['rev-parse', '--short=10', 'HEAD']).trim() +
    (world.git(['status', '--porcelain', '-uno']).trim() ? ' with your changes' : '');
  if (args[0] === '--guide') return void console.log(guide(world));
  if (args[0] === '--new') {
    const way = world.waysIn[args[1]];
    console.log(way ? wayWords(world, args[1], way) : `One of: ${Object.keys(world.waysIn).join(', ')}`);
    return;
  }
  if (args[0] === '--state') {
    const s = world.states[args[1]];
    if (!s)
      return void console.log(
        Object.entries(world.states)
          .map(([n, x]) => `${n}: ${x.is}`)
          .join('\n'),
      );
    const of = (key) =>
      world.features
        .filter((f) => f[key]?.includes(args[1]))
        .map((f) => f.name)
        .join(', ') || 'none';
    return void console.log(
      [
        `${args[1].toUpperCase()}: ${s.is} ${s.never ?? ''}`,
        'Every place that has to agree:',
        ...s.places.map((x) => `  ${short(x)}`),
        `Changed by: ${of('changes')}`,
        `Read by: ${of('reads')}`,
      ].join('\n'),
    );
  }
  const asked = args.join(' ').trim();
  if (!asked) {
    console.log(
      world.features
        .map((f) => `${f.name}: ${f.for}`)
        .sort()
        .join('\n'),
    );
    console.log(
      `\nOne of them: pnpm feature "<name>". What features share: pnpm feature --state. Adding something: pnpm feature --new <${Object.keys(world.waysIn).join('|')}>`,
    );
    return;
  }
  const path = asked.replace(/^\.\//, '').replace(/#.*$/, '');
  if (path.includes('/') && [path, `${NEXT}/${path}`].some((x) => world.isFile(x)))
    return void console.log(fileWords(world, world.isFile(path) ? path : `${NEXT}/${path}`));
  const hits = find(world, asked);
  if (!hits.length) return void console.log(none(world, asked));
  if (!find(world, asked, true).length)
    console.log(
      `No record is called "${asked}". What follows only holds these words, so it may be another feature, or "${asked}" isn’t built.\n`,
    );
  if (hits.length > 3) return void console.log(`${hits.length} features fit:\n${hits.map((f) => `  ${f.name}: ${f.for}`).join('\n')}`);
  console.log(hits.map((f) => answer(world, f, sha)).join('\n\n'));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
