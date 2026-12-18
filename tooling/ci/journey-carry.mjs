import { CANARY, pathKind } from './journey-touch.mjs';
import { pathReach, subscribesVia } from './journey-reach-map.mjs';

const SCOPED_UNSAFE =
  /^(?:packages\/ui\/|apps\/customer\/render-record\/|apps\/customer\/src\/(?:app|shared|styles|theme)\/|apps\/customer\/index\.html$|apps\/customer\/scripts\/render-record|tooling\/scripts\/local-test-stack\.mjs$|tooling\/scripts\/local-stack-services\/|tooling\/scripts\/local-stack-fixtures\/|tooling\/scripts\/journey-world\.mjs$)/;
const GRAPH_EXT = /\.(?:[cm]?[jt]sx?|mts|cts|css|html?)$/;

export const COMMENT_CODE = /\.(?:[cm]?[jt]s)$/;

export const CARRY_COMMITS = 10;
export const CARRY_CODE_FILES = 20;

/** External: GitHub's compare lists at most 300 files: a comparison that reaches it may hold more, so it carries nothing. */
export const COMPARE_FILES_MAX = 300;

const KEYWORDS_BEFORE_REGEX = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
  'default',
  'extends',
]);
const WORD = /[A-Za-z0-9_$#]/;

/** External: Bundlers and runtimes read webpack/Vite hints, pure marks and source map lines from comments. */
export const BUILD_COMMENT =
  /webpack|@vite-|[#@]__(?:PURE|NO_SIDE_EFFECTS|INLINE|NOINLINE|KEY)__|[#@] source(?:Mapping)?URL|@jsx|@preserve|@license/i;

export function stripComments(text) {
  const s = String(text).replace(/\r\n/g, '\n');
  if (/[\r\u2028\u2029]/.test(s)) return null;
  let out = '';
  let pendingSpace = '';
  let prev = '';
  const stack = [];
  let depth = 0;
  const flush = () => {
    if (out && pendingSpace) out += pendingSpace;
    pendingSpace = '';
  };
  const space = (nl) => {
    if (nl) pendingSpace = '\n';
    else if (!pendingSpace) pendingSpace = ' ';
  };
  const lineRest = (i) => {
    const e = s.indexOf('\n', i);
    return s.slice(i, e < 0 ? s.length : e);
  };
  const template = (i) => {
    let j = i;
    while (j < s.length) {
      const c = s[j];
      if (c === '\\') j += 2;
      else if (c === '`') {
        out += s.slice(i, j + 1);
        prev = 'value';
        return j + 1;
      } else if (c === '$' && s[j + 1] === '{') {
        out += s.slice(i, j + 2);
        stack.push(depth);
        depth++;
        prev = '{';
        return j + 2;
      } else j++;
    }
    return -1;
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const n = s[i + 1];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '\u00a0' || c === '\ufeff') {
      space(false);
      i++;
    } else if (c === '\n' || c === '\u2028' || c === '\u2029') {
      space(true);
      i++;
    } else if (c === '/' && n === '/') {
      const e = s.indexOf('\n', i);
      const end = e < 0 ? s.length : e;
      if (BUILD_COMMENT.test(s.slice(i, end))) {
        flush();
        out += s.slice(i, end);
      }
      i = end;
      space(false);
    } else if (c === '/' && n === '*') {
      const e = s.indexOf('*/', i + 2);
      if (e < 0) return null;
      if (BUILD_COMMENT.test(s.slice(i, e + 2))) {
        flush();
        out += s.slice(i, e + 2);
      }
      space(/[\n\u2028\u2029]/.test(s.slice(i + 2, e)));
      i = e + 2;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < s.length && s[j] !== c) {
        if (s[j] === '\n') return null;
        j += s[j] === '\\' ? 2 : 1;
      }
      if (j >= s.length) return null;
      flush();
      out += s.slice(i, j + 1);
      prev = 'value';
      i = j + 1;
    } else if (c === '`') {
      flush();
      out += '`';
      i = template(i + 1);
      if (i < 0) return null;
    } else if (c === '/') {
      const p = prev;
      const regex =
        p === '' ||
        (p.startsWith('word:') ? KEYWORDS_BEFORE_REGEX.has(p.slice(5)) : p !== 'value' && !/^[)\]}]$/.test(p) && p !== '++' && p !== '--');
      const unsure = p === ')' || p === '}' || p === ']' || p === '++' || p === '--';
      if (unsure && /[/'"`]/.test(lineRest(i + 1))) return null;
      flush();
      if (regex) {
        let j = i + 1;
        let cls = false;
        for (; j < s.length; j++) {
          const r = s[j];
          if (r === '\n') return null;
          if (r === '\\') j++;
          else if (r === '[') cls = true;
          else if (r === ']') cls = false;
          else if (r === '/' && !cls) break;
        }
        if (j >= s.length) return null;
        j++;
        while (j < s.length && /[a-z]/.test(s[j])) j++;
        out += s.slice(i, j);
        prev = 'value';
        i = j;
      } else {
        out += '/';
        prev = '/';
        i++;
      }
    } else if (WORD.test(c)) {
      let j = i;
      while (j < s.length && WORD.test(s[j])) j++;
      flush();
      const w = s.slice(i, j);
      out += w;
      prev = /^[0-9]/.test(w) ? 'value' : `word:${w}`;
      i = j;
    } else if (c === '}' && stack.length && depth - 1 === stack[stack.length - 1]) {
      flush();
      stack.pop();
      depth--;
      out += '}';
      i = template(i + 1);
      if (i < 0) return null;
    } else {
      flush();
      if (c === '{') depth++;
      else if (c === '}') depth--;
      out += c;
      prev = (c === '+' || c === '-') && n === c ? c + c : c;
      if (prev.length === 2) {
        out += n;
        i += 2;
      } else i++;
    }
  }
  if (stack.length) return null;
  return out;
}

const runsNone = (p) => pathKind(p).kind === 'none';

export async function quietDelta({ files, before, after, text }) {
  if (!Array.isArray(files)) return { quiet: false, why: 'its changed files could not be read' };
  if (files.length >= COMPARE_FILES_MAX) return { quiet: false, why: `GitHub lists ${files.length} changed files, perhaps not all` };
  let read = 0;
  let comments = 0;
  for (const f of files) {
    const p = String(f?.filename ?? '');
    const was = f?.previous_filename ? String(f.previous_filename) : null;
    if (!p) return { quiet: false, why: 'a changed file has no name' };
    if (runsNone(p) && (!was || runsNone(was))) continue;
    if (f?.status !== 'modified' || was || !COMMENT_CODE.test(p))
      return { quiet: false, code: true, why: `${p} is code a journeys run may run` };
    if (++read > CARRY_CODE_FILES) return { quiet: false, why: `more than ${CARRY_CODE_FILES} code files changed` };
    let a;
    let b;
    try {
      [a, b] = await Promise.all([text(p, before), text(p, after)]);
    } catch (e) {
      return { quiet: false, why: `${p} could not be read (${String(e?.message ?? e).slice(0, 120)})` };
    }
    if (typeof a !== 'string' || typeof b !== 'string') return { quiet: false, why: `${p} could not be read at both commits` };
    const x = stripComments(a);
    const y = stripComments(b);
    if (x === null || y === null) return { quiet: false, why: `${p}'s comments could not be told from its code for certain` };
    if (x !== y) return { quiet: false, code: true, why: `${p} changes code, not only its comments` };
    comments++;
  }
  return {
    quiet: true,
    why: `${files.length} changed file(s), none a journeys run executes${comments ? ` (${comments} with only comments or blank space changed)` : ''}`,
  };
}

export function scopedDirtyFiles(files, map, { head = null, subscribes = null } = {}) {
  if (!Array.isArray(files) || files.length >= COMPARE_FILES_MAX) return null;
  if (!map || !Array.isArray(map.journeys) || !map.journeys.length) return null;
  const dirty = new Set();
  const addIdx = (idxs) => {
    for (const i of idxs ?? []) if (map.journeys[i]) dirty.add(map.journeys[i]);
  };
  for (const f of files) {
    const p = String(f?.filename ?? '');
    const was = f?.previous_filename ? String(f.previous_filename) : null;
    if (!p) return null;
    const paths = was ? [p, was] : [p];
    if (paths.every((x) => pathKind(x).kind === 'none' || pathKind(x).kind === 'judge')) continue;
    for (const x of paths) {
      const k = pathKind(x);
      if (k.kind === 'none' || k.kind === 'judge') continue;
      if (k.kind === 'file') {
        dirty.add(k.file);
        continue;
      }
      if (!k.product || SCOPED_UNSAFE.test(x) || f?.status === 'added' || f?.status === 'removed' || was) return null;
      const key = k.as ?? x;
      if (key.startsWith('apps/customer/src/') && !Object.hasOwn(map.customer ?? {}, key) && !Object.hasOwn(map.importers ?? {}, key)) {
        return null;
      }
      const sub = key.startsWith('services/') ? (subscribes ? subscribes(key) : map.busLogged !== true) : false;
      let r;
      try {
        r = pathReach(map, key, sub, head);
      } catch {
        return null;
      }
      if (r.full || !Array.isArray(r.journeys)) return null;
      addIdx(r.journeys);
    }
  }
  if (!dirty.size) return dirty;
  for (const f of Object.keys(map.full ?? {})) dirty.add(f);
  for (const c of CANARY) dirty.add(c);
  if (dirty.size >= map.journeys.length) return null;
  return dirty;
}

async function scopedInputsForDelta(files, map, head, text) {
  let needHead = false;
  const svcPaths = [];
  for (const f of files ?? []) {
    const p = String(f?.filename ?? '');
    if (!p || f?.status === 'added' || f?.status === 'removed' || f?.previous_filename) continue;
    const k = pathKind(p);
    if (!k.product || SCOPED_UNSAFE.test(p)) continue;
    const key = k.as ?? p;
    if (key.startsWith('apps/customer/src/') && !Object.hasOwn(map.customer ?? {}, key) && Object.hasOwn(map.importers ?? {}, key)) {
      needHead = true;
    }
    if (key.startsWith('services/')) svcPaths.push(key);
  }
  let headIn = null;
  if (needHead && text) {
    const texts = new Map();
    for (const f of files ?? []) {
      const p = String(f?.filename ?? '');
      if (!GRAPH_EXT.test(p)) continue;
      const t = await text(p, head);
      if (typeof t !== 'string') return { head: null, subscribes: () => true };
      texts.set(p, t);
    }
    headIn = { texts, based: new Set(), dirs: new Map() };
  }
  const subs = new Map();
  if (svcPaths.length) {
    if (!text) return { head: headIn, subscribes: () => true };
    const read = async (p) => {
      try {
        return await text(p, head);
      } catch {
        return undefined;
      }
    };
    for (const p of svcPaths) {
      const t = await read(p);
      subs.set(p, t === undefined ? true : t !== null && (await subscribesVia(p, (x) => (x === p ? t : read(x)))));
    }
  }
  return { head: headIn, subscribes: (p) => subs.get(p) ?? false };
}

export async function carriedHeads({ head, commits, compare, text, map = null }) {
  const all = [...new Set((commits ?? []).map(String))];
  const at = all.indexOf(head);
  const shas = (at >= 0 ? all.slice(0, at) : all).filter((c) => /^[0-9a-f]{40}$/.test(c));
  const heads = [];
  const scoped = [];
  const lines = [];
  let complete = null;
  const back = shas.reverse();
  for (const c of back.slice(0, CARRY_COMMITS)) {
    let cmp;
    try {
      cmp = await compare(c, head);
    } catch (e) {
      lines.push(`${c.slice(0, 10)}: its comparison with the head could not be read (${String(e?.message ?? e).slice(0, 120)})`);
      complete = false;
      break;
    }
    if (cmp?.status !== 'ahead') {
      lines.push(`${c.slice(0, 10)}: the head does not hold it (${cmp?.status ?? 'unknown'})`);
      complete = false;
      break;
    }
    const q = await quietDelta({ files: cmp.files, before: c, after: head, text });
    if (!q.quiet) {
      let dirty = null;
      if (map) {
        const extra = await scopedInputsForDelta(cmp.files, map, head, text);
        dirty = scopedDirtyFiles(cmp.files, map, extra);
      }
      if (dirty !== null) {
        if (!dirty.size) {
          heads.push(c);
          lines.push(`${c.slice(0, 10)}: only non-runtime or judge-only files changed since, so its journeys runs count for the head`);
        } else {
          scoped.push({ sha: c, excluded: [...dirty].sort() });
          lines.push(`${c.slice(0, 10)}: ${dirty.size} journey file(s) changed since, so its clean runs carry every other journey`);
        }
        continue;
      }
      complete = q.code === true;
      lines.push(`${c.slice(0, 10)}: ${q.why}, so its journeys runs do not count for the head`);
      break;
    }
    heads.push(c);
    lines.push(`${c.slice(0, 10)}: ${q.why}, so its journeys runs count for the head`);
  }
  if (complete === null) complete = back.length <= CARRY_COMMITS;
  return { heads, scoped, lines, complete };
}

export function supersededRuns(
  runs,
  { head, carried = [], scoped = [], complete = false, self, repo, branch, workflow = '.github/workflows/real-app-journeys.yml' },
) {
  if (complete !== true) return [];
  const keep = new Set([head, ...carried, ...scoped.map((s) => (typeof s === 'string' ? s : s?.sha)).filter(Boolean)]);
  return (runs ?? [])
    .filter(
      (r) =>
        r?.event === 'pull_request' &&
        r?.path === workflow &&
        r?.head_branch === branch &&
        r?.repository?.full_name === repo &&
        r?.head_repository?.full_name === repo &&
        r?.status !== 'completed' &&
        !keep.has(r?.head_sha) &&
        Number(r?.id) < Number(self),
    )
    .map((r) => r.id);
}
