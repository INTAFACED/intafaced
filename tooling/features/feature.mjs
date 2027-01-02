#!/usr/bin/env node
// `pnpm feature "trailing stop"` prints one feature: what it is for, what it must never change, where it stands in the code now, and what shares a state with it.
// `pnpm feature <a file>` prints which features that file belongs to, and what Bombadil plays and tests of it. `pnpm feature --check` is the gate. It needs no packages. How to write a record: docs/agents/features.md.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { picks } from '../bombadil/before.mjs';
import { RULES } from '../bombadil/tested.mjs';

const HERE = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const NEXT = 'apps/customer/src/next';
const MAP = `${NEXT}/feature-map.ts`;
const WAITING = 'tooling/features/undescribed.json';
export const MOST_WORDS = 80;
const GUIDE = 'docs/agents/features.md';

const LISTS = ['panels', 'desks', 'rooms', 'keys', 'does'];
const WORDS = ['name', 'for', 'note'];
const ARRAYS = ['called', 'never', 'reads', 'changes', ...LISTS, 'code', 'decides', 'marks', 'proof'];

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
  const paths = ['apps', 'services', 'crates', 'packages', ':(glob)**/*.feature.ts'];
  const files = git(['ls-files', '-co', '--exclude-standard', '--deduplicate', '--', ...paths])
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
  /** Of each file that holds one of these words, in any case and also inside a longer word, the lines with them. */
  const linesWith = (words) => {
    const by = new Map();
    // A letter outside ASCII keeps its case in git, so it is asked for in both.
    const either = [...new Set(words.flatMap((w) => [w, w.toUpperCase()]))].flatMap((w) => ['-e', w]);
    const how = ['--untracked', '-I', '-i', '-F', '-n', '--heading', '--no-color', '--no-column'];
    const found = spawnSync('git', ['-C', root, 'grep', ...how, ...either, '--', ...code], { encoding: 'utf8', maxBuffer: 1024 ** 3 });
    if (found.error || found.status > 1) throw found.error ?? new Error(found.stderr);
    let lines;
    // The name of a file stands on a line of its own, and every line of it begins with its number.
    for (const line of found.stdout.split('\n'))
      if (/^\d+:/.test(line)) lines.push(line.slice(line.indexOf(':') + 1));
      else if (line) by.set(line, (lines = []));
    return new Map([...by].map(([path, lines]) => [path, lines.join('\n')]));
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
    linesWith,
    size: (path) => statSync(join(root, path), { throwIfNoEntry: false })?.size ?? 0,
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
    rules: RULES,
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

// A decision is named by the record. A mention in a caller, a test or a comment isn't its definition.
function decision(world, f, name) {
  const refs = f.code.filter((ref) => ref.endsWith(`#${name}`));
  if (refs.length !== 1 || !/^\w+$/.test(name) || TESTS.test(refs[0]) || wrongRef(world, refs[0])) return;
  const [path] = refs[0].split('#');
  const definition = new RegExp(
    `^\\s*(?:(?:export|private|public|static|async|pub|function|fn)\\s+)+${name}\\s*\\(|^\\s*(?:export\\s+)?const\\s+${name}\\s*=`,
  );
  const line = world
    .read(path)
    .split('\n')
    .findIndex((s) => definition.test(s));
  if (line >= 0) return { ref: refs[0], line: line + 1 };
}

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
    if (Array.isArray(f.decides))
      for (const name of f.decides)
        if (!decision(world, f, name)) say(f.path, `decides: name one definition of ${name} in code as path#${name}`);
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

  // A promise in new words has to be held against its rule anew, or it would silently stand there as one that nobody tries.
  for (const [rule, { keeps = [] }] of Object.entries(world.rules))
    for (const [path, words] of keeps) {
      const f = features.find((one) => one.path === path);
      if (!f?.never?.includes(words))
        say(
          'tooling/bombadil/tested.mjs',
          `${rule} keeps "${words}", and ${f ? `${path} promises that no more` : `there is no record ${path}`}. Name the promise the rule judges whole now, or take the pair out`,
        );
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
  const size = / (?:on|from) (the|my) (phone|mobile|desk|desktop|computer)\W*$/i;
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
  'what when where which who whose why while there their its happens before after they them my our we you your i me this that these those be been are was were am has have had can could should would will does did if so no not never but from as than then somebody someone something person people'
    .split(' ')
    .flatMap(stems),
);
/** What a question is about: each word once, however often it was said. */
const subject = (asked) => [...new Set(meant(asked))].filter((w) => !ASKING.has(w));

const MINE = new Set(['a', 'an', 'the', 'my']);
const BEING = new Set('be been being is was has have to get gets got went'.split(' '));
/** Whether `word` is this verb as people write it: move, moves, moved, moving. */
const isVerb = (word, verb) => {
  const root = verb.replace(/e$/, '');
  return [verb, `${verb}s`, `${root}ed`, `${root}ing`].includes(word);
};

/** The records whose thing the question acts on: "moving my stop" is the "move a stop" of a record, whatever else the question holds.
 * The verbs come from names like "move a stop". The thing is the longest name that stands there, so "move my stop entry" isn't about a stop. */
function actedOn({ features }, asked) {
  const words = plain(asked).split(' '),
    told = words.map(stem),
    coins = new Set((asked.match(/\b[A-Z][A-Z0-9]{1,5}\b/g) ?? []).map(plain)),
    things = [],
    acts = [];
  for (const f of features)
    for (const name of [f.name, ...(f.called ?? [])].map(plain)) {
      things.push({ f, said: name.split(' ').map(stem) });
      const [verb, one, ...thing] = name.split(' ');
      if (!MINE.has(one) || !thing.length || ASKING.has(stem(verb)) || EMPTY.has(verb)) continue;
      const said = thing.map(stem);
      things.push({ f, said });
      acts.push({ f, verb, said });
    }
  /** Who owns the thing that stands at `at`, if this word is something one does to it. */
  const owners = (word, at) => {
      const thing = thingAt(at),
        does = acts.filter(({ verb }) => isVerb(word, verb)),
        own = thing?.owners.filter((f) => does.some((act) => act.f === f)) ?? [];
      if (own.length || !thing) return own;
      // A stop entry is a thing of its own, also where its record doesn't say that it can be moved like a stop.
      const name = ` ${told.slice(at, at + thing.length).join(' ')} `;
      return does.some(({ said }) => name.includes(` ${said.join(' ')} `)) ? thing.owners : [];
    },
    /** "The stop of a spread" is a question about the spread. */
    thingAt = (at) => {
      const here = things.filter(({ said }) => said.every((w, n) => told[at + n] === w)),
        length = Math.max(0, ...here.map(({ said }) => said.length));
      return length && words[at + length] !== 'of'
        ? { length, owners: here.filter((x) => x.said.length === length).map((x) => x.f) }
        : null;
    };
  const after = words.flatMap((word, i) => {
    let at = i + 1;
    while (MINE.has(words[at])) at++;
    // "Closed trades" says which trades, not what is done to them.
    if (at === i + 1 && word.endsWith('ed')) return [];
    return owners(word, coins.has(words[at]) && !thingAt(at) ? at + 1 : at);
  });
  if (after.length) return new Set(after);
  // "Can my stop be moved": the verb comes after its thing.
  return new Set(
    words.flatMap((_, i) => {
      const end = i + (thingAt(i)?.length ?? 0);
      let at = end;
      while (BEING.has(words[at])) at++;
      return end > i && at > end && words[at] ? owners(words[at], i) : [];
    }),
  );
}

/** What the sentences of a record may count where its names say less than that. */
const ALONE = 0.25;
/** What words of the question that stand together in one name count on top. More would let a common pair beat a rare word. */
const TOGETHER = 0.25;

/** A whole name can describe a condition on another feature. Weigh it alongside the subject of the question.
 * What the question does to a thing goes before the words around it. */
export function nearest({ features }, asked) {
  const words = subject(asked).filter((w) => !BEING.has(w)), // "Did my friend get paid" isn't about getting, though "Get back in" is a title.
    sentence = ` ${stems(asked).join(' ')} `,
    acted = actedOn({ features }, asked),
    // A record that is a question itself, like "What an order does to the rest", is asked for when all its words are there.
    asks = (f) => stems(f.name).some((w) => ASKING.has(w)) && stems(f.name).every((w) => EMPTY.has(w) || sentence.includes(` ${w} `)),
    named = (f) =>
      [f.name, ...(f.called ?? [])].some((name) => subject(name).length > 1 && sentence.includes(` ${stems(name).join(' ')} `)),
    holds = features.map((f) => ({
      names: new Set([f.name, ...(f.called ?? [])].flatMap(stems)),
      prose: new Set([f.for, ...(f.never ?? []), f.note ?? ''].flatMap(stems)),
    })),
    inNames = (w) => holds.filter(({ names }) => names.has(w)).length,
    /** The words of a title that the question asks for. "Money" alone, the commonest word of "Protected money", doesn't say which money.
     * "Account and security" is two titles. */
    titled = (f) =>
      new Set(
        f.name.split(/ and |, /).flatMap((part) => {
          const own = subject(part),
            most = Math.max(...own.map(inNames)),
            said = own.filter((w) => words.includes(w));
          return own.length === 1 || said.some((w) => inNames(w) < most) ? said : [];
        }),
      ),
    held = holds.map(({ names, prose }) => {
      return words.filter((w) => names.has(w) || prose.has(w)).map((w) => ({ w, inName: names.has(w) }));
    }),
    times = new Map();
  for (const { w } of held.flat()) times.set(w, (times.get(w) ?? 0) + 1);
  return features
    .map((f, i) => {
      const title = titled(f);
      const whole = named(f);
      const sumOf = (part) => part.reduce((sum, { w }) => sum + (title.has(w) ? 2 : 1) / times.get(w), 0);
      /** For each of its names, the words of the question that stand in it. */
      const saidIn = [f.name, ...(f.called ?? [])].map(stems).map((name) => held[i].filter(({ w }) => name.includes(w)));
      // "Send money to a friend" holds both words of a question. A friend in one name and money in another say less.
      const together = Math.max(
        0,
        ...saidIn.filter((said) => said.length > 1).map((said) => said.reduce((sum, { w }) => sum + 1 / times.get(w), 0)),
      );
      const byName = sumOf(held[i].filter((x) => x.inName)) + TOGETHER * together,
        byProse = sumOf(held[i].filter((x) => !x.inName));
      // What a record is called says what it is about. Its sentences can hold any word by chance, and one that stands in no other record would count the
      // most there. So they only back up a name, and a record that no word of the question names comes after those that one does.
      // A title that is asked for counts twice, and the sentences only where a whole name was said.
      const backed = Math.min(byProse, Math.max(byName, ALONE));
      return {
        f,
        named: whole,
        acted: acted.has(f),
        first: acted.has(f) || (acted.size > 0 && asks(f)),
        called: byName > 0,
        about: saidIn.filter((said) => said.length > 0).length / saidIn.length,
        words: held[i].map(({ w }) => w),
        sum: (whole || title.size ? 2 : 1) * byName + (whole ? 2 : 1) * backed,
      };
    })
    .filter(({ named, first, sum }) => named || first || sum >= 0.1)
    .sort(
      (x, y) =>
        Number(y.first) - Number(x.first) ||
        Number(y.named || y.words.length > 1) - Number(x.named || x.words.length > 1) ||
        Number(y.called) - Number(x.called) ||
        y.sum - x.sum ||
        Number(y.named) - Number(x.named) ||
        // Of two that fit alike, the one more of whose names speak of it.
        y.about - x.about,
    )
    .slice(0, 5);
}

/** Prefer a path or test title that uses the question's words. Fall back to the first surviving reference. */
function placeFor(world, refs, words) {
  const matches = (text) => {
    const has = new Set(stems(text.replace(/([a-z])(?=[A-Z])/g, '$1 ')));
    return words.filter((w) => [w, `${w}d`, `${w}ed`, `${w}${w.at(-1)}ed`].some((form) => has.has(form))).length;
  };
  const fits = (ref) => {
    const path = ref.split('#')[0];
    // The app lies in a folder called "next", which says nothing about "the next payment".
    const own = matches(short(ref));
    if (!TESTS.test(path) || !world.isFile?.(path)) return own;
    // Words from unrelated tests in a large file don't describe one case.
    const titles = all(world.read(path), /^\s*(?:it|test|describe)\(['"](.+?)['"],/gm);
    return Math.max(own, ...titles.map(matches));
  };
  return (refs ?? [])
    .filter((ref) => !wrongRef(world, ref))
    .map((ref) => [ref, fits(ref)])
    .sort((a, b) => b[1] - a[1])[0]?.[0];
}

function decisions(world, f) {
  return (f.decides ?? []).map((name) => decision(world, f, name)).filter(Boolean);
}

// Show the evidence behind a guess without claiming that a matching file owns a decision.
function trace(world, f, named) {
  const lines = named.length
    ? named.map(({ ref, line }) => `decision: ${ref} (line ${line})`)
    : ['decision: not identified in this record'];
  const layers = new Set(named.map(({ ref }) => areaOf(ref)));
  for (const ref of f.code ?? []) {
    const layer = areaOf(ref);
    if (!layer || layers.has(layer) || SCREENS.includes(layer) || !ref.includes('#') || wrongRef(world, ref)) continue;
    layers.add(layer);
    lines.push(`related code: ${ref}`);
  }
  const screens = [...new Set(Object.values(f.on ?? {}))].filter((p) => !wrongRef(world, p));
  if (screens.length) lines.push(`screens: ${screens.join(', ')}`);
  if (f.reads?.length) lines.push(`depends on: ${f.reads.join(', ')} (pnpm feature --state <name>)`);
  for (const state of f.changes ?? []) {
    if (!named.length) {
      const places = world.states?.[state]?.places.filter((ref) => !wrongRef(world, ref)) ?? [];
      if (places.length) lines.push(`shared ${state}: ${places.slice(0, 2).join(', ')}`);
    }
    const readers = world.features.filter((o) => o !== f && o.reads?.includes(state)).map((o) => o.name);
    lines.push(
      `changes ${state} · readers: ${readers.slice(0, 4).join(', ') || 'none recorded'}${readers.length > 4 ? ` … pnpm feature --state ${state}` : ''}`,
    );
  }
  return lines;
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

/**
 * Half of all screens stand in no record, because nobody lists the pieces of a screen. The code says whose they are: the nearest file that draws it and
 * does stand in one. Empty when that is nobody, or more than three: then it is a shared part.
 */
export function drawnFor(world, path) {
  if (!path.startsWith(`${NEXT}/`)) return [];
  world.drawers ??= (() => {
    const by = new Map(),
      code = new Set(
        world.files.filter((f) => f.startsWith(`${NEXT}/`) && /\.tsx?$/.test(f) && !TESTS.test(f) && !f.endsWith('.feature.ts')),
      );
    for (const f of code)
      for (const [, to] of world.read(f).matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)) {
        const at = posix.join(posix.dirname(f), to),
          its = [at, `${at}.tsx`, `${at}.ts`, `${at}/index.tsx`, `${at}/index.ts`].find((p) => code.has(p));
        if (its) by.set(its, (by.get(its) ?? new Set()).add(f));
      }
    return by;
  })();
  const owners = (p) =>
    world.features.filter((f) =>
      [...(f.code ?? []), ...Object.values(f.on ?? {})].some((ref) => {
        const at = ref.replace(/#.*$/, '');
        return at === p || p.startsWith(`${at}/`);
      }),
    );
  const seen = new Set([path]);
  let now = [path];
  while (now.length) {
    now = [...new Set(now.flatMap((p) => [...(world.drawers.get(p) ?? [])]))].filter((p) => !seen.has(p));
    for (const p of now) seen.add(p);
    const found = [...new Set(now.flatMap(owners))];
    if (found.length) return found.length > 3 ? [] : found;
  }
  return [];
}

/**
 * A feature that is new brings its page along. One that grows left it behind (2 January: five friends in the app, four on the page), because nobody was
 * told. So whoever adds words to a screen and no line to its page hears which page that is. It stops nobody. Null: no page, or a file too many share.
 */
export function pageHint(world, files, addsWords) {
  if (!addsWords || files.some((f) => f.startsWith(`${NEXT}/manual/pages/`))) return null;
  const pages = new Set();
  for (const f of files.filter(
    (x) => x.startsWith(`${NEXT}/`) && /\.tsx?$/.test(x) && !TESTS.test(x) && !/\/(speech|manual)\/|\.feature\.ts$/.test(x),
  )) {
    const { starts, words } = ofFile(world, f),
      its = [starts, words, drawnFor(world, f)].find((some) => some.length) ?? [],
      about = world.pages.filter((one) => one.about.some((name) => its.some((x) => x.name === name)));
    if (about.length < 3) for (const one of about) pages.add(one.path);
  }
  if (!pages.size || pages.size > 3) return null;
  return `(you added words to a screen that people read about in ${[...pages].map(short).join(', ')}: is a line there untrue now, or does it miss what you added? Then correct it here too)`;
}

/** The promises of a record as they are listed everywhere, and how many of them the robot tries to break (`keeps` in tooling/bombadil/tested.mjs). */
function triedOf({ rules }, f) {
  const tried = new Set(
    Object.values(rules).flatMap(({ keeps = [] }) => keeps.filter(([path]) => path === f.path).map(([, words]) => words)),
  );
  return {
    tried: tried.size,
    said: f.never.map((words) => `${words}${tried.has(words) ? ' (Bombadil tries to break this each night)' : ''}`),
  };
}

/** What a change of this file plays before it goes in, by the same choice as its pull request (`picks` in tooling/bombadil/before.mjs). */
async function playsFor(world, path, promised) {
  const rows = await picks([path], world);
  return (
    (rows.length ? `BOMBADIL PLAYS a change here in its pull request: ${rows.join(', ')}.` : 'BOMBADIL PLAYS nothing for a change here.') +
    (promised ? ' It tries only the promises marked so. Try the others yourself.' : '')
  );
}

async function fileWords(world, path) {
  const { starts, proof, words, states } = ofFile(world, path),
    drawn = starts.length || words.length ? [] : drawnFor(world, path),
    out = [path],
    list = (title, items) => items.length && out.push(title, ...items.map((x) => `  ${x}`)),
    full = (f) =>
      [
        `${f.name}: ${f.for}`,
        ...triedOf(world, f).said.map((n) => `  never: ${n}`),
        ...explained(world, f).map((page) => `  manual: ${page}`),
      ].join('\n  ');
  list('PART OF', starts.map(full));
  list('ALSO HOLDS WORDS OF', words.map(full));
  list('NO RECORD NAMES IT. It is drawn for', drawn.map(full));
  list(
    'PROOF FOR (suggested tests, not run by this command)',
    proof.map((f) => f.name),
  );
  for (const f of starts)
    for (const { ref, line } of decisions(world, f))
      if (ref.startsWith(`${path}#`)) out.push(`DECISION for ${f.name}: ${ref} (line ${line})`);
  for (const s of states) {
    const named = (key) => world.features.filter((f) => f[key]?.includes(s)).map((f) => f.name);
    out.push(
      `IT WORKS OUT ${s}: ${world.states[s].is} ${world.states[s].never ?? ''}`.trimEnd(),
      `  read by: ${named('reads').join(', ')}`,
    );
  }
  if (out.length === 1) out.push('No record names it. Ask for the feature it serves: pnpm feature "<name>"');
  out.splice(1, 0, await playsFor(world, path, starts.length + words.length + drawn.length > 0));
  return out.join('\n');
}

/** What changes one of these can lose somebody an order, a stop or money. */
const NEAR_MONEY = ['order', 'protection', 'balance', 'spendable', 'transfer'];
/** What it must never lose, and where money is near, how much of that the robot tries. */
function promises(world, f) {
  const { tried, said } = triedOf(world, f);
  const lines = said.map((words) => `  ${words}`);
  if (!f.changes?.some((state) => NEAR_MONEY.includes(state))) return lines;
  const rest = tried < f.never.length ? ' What it doesn’t try, try yourself.' : '';
  return [
    ...lines,
    `Bombadil tries ${tried} of ${f.never.length}.${rest} It plays your branch with: node tooling/bombadil/bombadil.mjs --branch <branch>`,
  ];
}

export function answer(world, f, sha) {
  const { features, states } = world,
    out = [],
    list = (title, items) => items?.length && out.push(title, ...items.map((x) => `  ${x}`)),
    others = (of, key) => features.filter((o) => o !== f && of.some((s) => o[key]?.includes(s)));
  out.push(`${f.name.toUpperCase()}: ${f.for}`, `  record: ${f.path}`);
  out.push('MUST NEVER CHANGE', ...promises(world, f));
  if (f.note) list('KNOW', [f.note]);
  out.push(`ON THE DESKTOP ${short(f.on.desktop)}`, `ON THE PHONE ${short(f.on.phone)}`);
  const named = decisions(world, f);
  if (named.length)
    list(
      'DECISIONS IN THIS RECORD',
      named.map(({ ref, line }) => `${ref} (line ${line})`),
    );
  else out.push('No decision function identified in this record. Check the shared states below.');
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
  // Most features read the same few states, so all of them is a list that nobody reads. The closest share the most; the command names the rest.
  const shared = (o) => (f.changes ?? []).filter((s) => o.reads?.includes(s)).length,
    after = others(f.changes ?? [], 'reads').sort((a, b) => shared(b) - shared(a));
  if (after.length)
    out.push(
      `A CHANGE HERE REACHES, closest first: ${after
        .slice(0, 6)
        .map((o) => o.name)
        .join(
          ', ',
        )}${after.length > 6 ? ` and ${after.length - 6} more: ${f.changes.map((s) => `pnpm feature --state ${s}`).join(', ')}` : ''}`,
    );
  for (const way of Object.values(world.waysIn))
    if (way.with?.some((s) => f.changes?.includes(s)))
      out.push(`${way.is.toUpperCase()} has to agree with these too`, ...places(world, way));
  list(
    'PROOF THAT EXISTS (suggested tests, not run by this command · node tooling/ci/journey-run.mjs)',
    f.proof.filter((ref) => !wrongRef(world, ref)),
  );
  out.push('IN A PLAN: name every file above that the change meets, with what changes there, or that it stays as it is and why.');
  return out.join('\n');
}

const wayWords = (world, name, way) =>
  [
    `${way.is.toUpperCase()} touches all of these (pnpm feature --new ${name})`,
    ...places(world, way),
    ...(way.with ? [] : ['  its own <name>.feature.ts']),
  ].join('\n');

const sourceFile = (path) =>
  /^(apps|services|crates|packages)\/[^/]+\/(src|tests)\//.test(path) &&
  /\.(tsx?|rs|m?js)$/.test(path) &&
  !/\.feature\.ts$|\/laws-source\.test\.ts$|\/speech\/|\/feature-map\.ts$/.test(path);

const codeWords = (text) =>
  text
    .replace(/([a-z])(?=[A-Z])/g, '$1 ')
    .toLowerCase()
    .match(/[\p{L}\p{N}]{3,}/gu) ?? [];
/** How many bytes of our code hold one such word. Only for the average length of a file, where a few percent change next to nothing. */
const BYTES_A_WORD = 8.88;

/** A record describes the feature, but can miss the file where a detail lives. Look in the code itself.
 * BM25: repeated words count less each time, a rare word more, and long files don't win by being long.
 * Git finds the lines that hold the words. Only a file that could still be the best of its layer is read whole, for its length.
 * A world without `linesWith` and `size` reads every file, with the same answer. */
function relatedSource({ files, read, linesWith, size = (path) => read(path).length }, asked) {
  const wanted = new Set(subject(asked).filter((w) => w.length >= 3));
  if (wanted.size < 2) return [];
  const sources = files.filter(sourceFile),
    lines = linesWith?.([...wanted]),
    frequency = new Map(),
    candidates = [];
  for (const path of sources) {
    const hits = new Map();
    for (const word of codeWords((lines ? lines.get(path) : read(path)) ?? '')) {
      const key = stem(word);
      if (wanted.has(key)) hits.set(key, (hits.get(key) ?? 0) + 1);
    }
    for (const key of hits.keys()) frequency.set(key, (frequency.get(key) ?? 0) + 1);
    if (hits.size >= 2) candidates.push({ path, hits });
  }
  if (!candidates.length) return [];
  const average = sources.reduce((sum, path) => sum + size(path), 0) / sources.length / BYTES_A_WORD,
    rare = (word) => Math.log((sources.length + 1) / (frequency.get(word) + 0.5)),
    before = (a, b) => b.score - a.score || a.path.localeCompare(b.path),
    best = new Map();
  // However often a word stands in a file, it never counts more than its rarity. So the sum of those is the most a file can reach.
  for (const { path, hits, most } of candidates
    .map((it) => ({ ...it, most: [...it.hits.keys()].reduce((sum, word) => sum + rare(word), 0) }))
    .sort((a, b) => b.most - a.most)) {
    const layer = TESTS.test(path) ? 'tests' : SCREENS.includes(areaOf(path)) ? 'screens' : path.split('/')[0],
      leader = best.get(layer);
    if (leader && most < leader.score) continue;
    const weight = 1.2 * (0.25 + (0.75 * codeWords(read(path)).length) / average);
    let score = 0;
    for (const [word, n] of hits) score += (rare(word) * n) / (n + weight);
    const it = { path, score, words: [...hits.keys()] };
    if (!leader || before(it, leader) < 0) best.set(layer, it);
  }
  return [...best.values()].sort(before).slice(0, 5);
}

function guess(world, { f, words, acted }, about, first) {
  const named = decisions(world, f);
  const refs = named.map(({ ref }) => ref);
  const start = placeFor(world, refs.length ? refs : f.code, about);
  const tests = Object.values(Object.groupBy(f.proof ?? [], (ref) => ref.split('/')[0]))
    .map((refs) => placeFor(world, refs, about))
    .filter(Boolean);
  // Where the question acts on this thing, the test beside a decision says more than one whose titles share a word.
  const beside =
    first && acted
      ? [start, ...refs]
          .map((ref) => ref?.replace(/#.*$/, '').replace(/\.ts$/, '.test.ts'))
          .find((ref) => f.proof?.includes(ref) && !wrongRef(world, ref))
      : undefined;
  const proof = beside || placeFor(world, tests, about);
  const lines = [
    `  ${f.name} (${words.join(', ')}): ${f.for}`,
    `    start: ${start ?? 'no place that exists is recorded'}`,
    `    proof: ${proof ?? 'none that exists is recorded'}`,
  ];
  if (first) {
    lines.push(...trace(world, f, named).map((s) => `    ${s}`));
    for (const ref of tests) if (ref !== proof) lines.push(`    also test: ${ref}`);
    lines.push(`    full record: pnpm feature "${f.name}"`);
  }
  return lines;
}

export function none(world, asked) {
  const { grep } = world,
    guesses = nearest(world, asked),
    close = guesses.filter(({ words, named }) => named || words.length >= 2 || guesses[0].words.length < 2),
    about = subject(asked),
    words = plain(asked)
      .split(' ')
      .filter((w) => w.length > 2),
    near = [words.join('_'), words.join('-'), words.join(' '), words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('')],
    hits = near[0]
      ? [
          ...new Set(
            grep([...new Set(near)], ['-i'])
              .map(([path]) => path)
              .filter(sourceFile),
          ),
        ]
      : [],
    related =
      close[0]?.words.length >= 2 && decisions(world, close[0].f).length
        ? []
        : relatedSource(world, asked).filter(({ path }) => !hits.includes(path));
  return [
    `No record is called "${asked}". That does not mean it isn’t built.`,
    ...(close.length
      ? [
          'The nearest records. Only a guess from the words in brackets. Suggested tests were not run by this command.',
          ...close.flatMap((match, i) => guess(world, match, about, i === 0)),
        ]
      : []),
    ...(hits.length ? ['Exact text only (ownership unknown, tests not run):', ...hits.slice(0, 25).map((x) => `  ${short(x)}`)] : []),
    ...(related.length
      ? [
          'Possible leads from shared words only. Tests not run:',
          ...related.map(({ path, words }) => `  ${areaOf(path)}: ${path} (${words.join(', ')})`),
        ]
      : hits.length || close.length
        ? []
        : ['No matching source found. Try another name for it.']),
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
      const hint = pageHint(world, args.slice(1), true);
      if (hint) console.log(hint);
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
  if (path.includes('/') || /\.[\w]+$/.test(path)) {
    const file = !path.startsWith('/') && !path.split('/').includes('..') && [path, `${NEXT}/${path}`].find(world.isFile);
    if (file) return void console.log(await fileWords(world, file));
    if (
      !/\s/.test(path) &&
      (/^(apps|packages|crates|services|tooling|live|base|ui)\//.test(path) || /\.(tsx?|rs|m?js|json|md|css)$/.test(path))
    )
      return void console.log(`File not found: ${path}. Check the repository path. No feature inferred.`);
  }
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
