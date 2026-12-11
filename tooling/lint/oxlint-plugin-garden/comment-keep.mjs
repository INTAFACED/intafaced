// Every comment in a file, found by a real parser (oxc for JS and TS) or a small lexer (Rust, SQL, CSS, shell-like,
// HTML), and the keep-list class each one falls in. One reader for the count, the codemod and the lint.
import { createRequire } from 'node:module';

const JS = /\.(?:[cm]?[jt]sx?)$/u;
const RUST = /\.rs$/u;
const C_LIKE = /\.(?:sol|java|kt|swift|go|c|h|cc|cpp|proto|gradle|jsonc|scss|tla)$|(?:^|\/)tsconfig[\w.-]*\.json$/u;
const CSS = /\.css$/u;
const SQL = /\.sql$/u;
const HASH =
  /\.(?:sh|bash|envsh|py|ya?ml|toml|rb|conf|properties|pro|gitignore|dockerignore|gitattributes|prettierignore|npmrc|example|template)$|(?:^|\/)(?:Dockerfile[\w.-]*|Makefile|\.env[\w.-]*)$/u;
const MARKUP = /\.(?:html|svg|xml|plist)$/u;

/** The language family a path's comments are read with, or null for a file with none (data, prose, binaries). */
export function familyOf(path) {
  if (/\.d\.[cm]?ts$/u.test(path) && /(?:^|\/)node_modules\//u.test(path)) return null;
  if (JS.test(path)) return 'js';
  if (RUST.test(path)) return 'rust';
  if (C_LIKE.test(path)) return 'c';
  if (CSS.test(path)) return 'css';
  if (SQL.test(path)) return 'sql';
  if (HASH.test(path)) return 'hash';
  if (MARKUP.test(path)) return 'markup';
  return null;
}

/** [{ start, end }] of every comment in the text, end exclusive. */
export function commentsOf(path, text) {
  const fam = familyOf(path);
  if (fam === 'js') return jsComments(path, text);
  if (fam === 'rust') return cComments(text, { nested: true, rust: true });
  if (fam === 'c') return cComments(text, {});
  if (fam === 'css') return cComments(text, { noLine: true });
  if (fam === 'sql') return sqlComments(text);
  if (fam === 'hash') return hashComments(path, text);
  if (fam === 'markup') return markupComments(text);
  return [];
}

/** oxc's parser language for a JS or TS path. */
export function langOf(path) {
  const ext = path.slice(path.lastIndexOf('.') + 1);
  if (ext === 'tsx') return 'tsx';
  if (ext === 'ts' || ext === 'mts' || ext === 'cts') return 'ts';
  return ext === 'jsx' ? 'jsx' : 'js';
}

let parseSync = null;
function jsComments(path, text) {
  parseSync ??= createRequire(import.meta.url)('oxc-parser').parseSync;
  const lang = langOf(path);
  const r = parseSync(path, text, { lang, sourceType: 'unambiguous' });
  if (r.errors?.length && !r.program?.body?.length) throw new Error(path + ': does not parse: ' + r.errors[0].message);
  const out = r.comments.map((c) => ({ start: c.start, end: c.end }));
  if (r.program.hashbang && !out.some((c) => c.start === r.program.hashbang.start))
    out.unshift({ start: r.program.hashbang.start, end: r.program.hashbang.end, hashbang: true });
  return out;
}

function cComments(s, { nested = false, rust = false, noLine = false }) {
  const out = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (ch === '/' && s[i + 1] === '/' && !noLine) {
      const e = s.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out.push({ start: i, end });
      i = end;
    } else if (ch === '/' && s[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth) {
        if (nested && s[j] === '/' && s[j + 1] === '*') {
          depth++;
          j += 2;
        } else if (s[j] === '*' && s[j + 1] === '/') {
          depth--;
          j += 2;
        } else j++;
      }
      out.push({ start: i, end: j });
      i = j;
    } else if (rust && (ch === 'r' || (ch === 'b' && s[i + 1] === 'r')) && !/[\w]/u.test(s[i - 1] ?? '')) {
      let j = i + (ch === 'b' ? 2 : 1);
      let hashes = 0;
      while (s[j] === '#') {
        hashes++;
        j++;
      }
      if (s[j] === '"') {
        const close = '"' + '#'.repeat(hashes);
        const e = s.indexOf(close, j + 1);
        i = e < 0 ? n : e + close.length;
      } else i++;
    } else if (ch === '"' || (ch === "'" && !rust) || (ch === '\x60' && !rust && false)) {
      i = skipQuoted(s, i, ch);
    } else if (ch === "'" && rust) {
      if (s[i + 1] === '\\') i = skipQuoted(s, i, "'");
      else {
        const cp = s.codePointAt(i + 1);
        const w = cp > 0xffff ? 2 : 1;
        i = s[i + 1 + w] === "'" ? i + 2 + w : i + 1;
      }
    } else i++;
  }
  return out;
}

function skipQuoted(s, i, q) {
  let j = i + 1;
  while (j < s.length && s[j] !== q) {
    if (s[j] === '\\') j++;
    j++;
  }
  return j + 1;
}

function sqlComments(s) {
  const out = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (ch === '-' && s[i + 1] === '-') {
      const e = s.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out.push({ start: i, end });
      i = end;
    } else if (ch === '/' && s[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth) {
        if (s[j] === '/' && s[j + 1] === '*') {
          depth++;
          j += 2;
        } else if (s[j] === '*' && s[j + 1] === '/') {
          depth--;
          j += 2;
        } else j++;
      }
      out.push({ start: i, end: j });
      i = j;
    } else if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < n) {
        if (s[j] === ch && s[j + 1] === ch) j += 2;
        else if (s[j] === ch) break;
        else j++;
      }
      i = j + 1;
    } else i++;
  }
  return out;
}

function hashComments(path, s) {
  const out = [];
  const py = path.endsWith('.py');
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (ch === '#') {
      const prev = s[i - 1];
      if (prev === undefined || prev === '\n' || prev === ' ' || prev === '\t') {
        const e = s.indexOf('\n', i);
        const end = e < 0 ? n : e;
        out.push({ start: i, end, hashbang: i === 0 && s[1] === '!' });
        i = end;
      } else i++;
    } else if (py && (s.startsWith('"""', i) || s.startsWith("'''", i))) {
      const e = s.indexOf(s.slice(i, i + 3), i + 3);
      i = e < 0 ? n : e + 3;
    } else if (ch === '"' || ch === "'") {
      const e = s.indexOf('\n', i);
      const lineEnd = e < 0 ? n : e;
      let j = i + 1;
      while (j < lineEnd && s[j] !== ch) {
        if (s[j] === '\\' && ch === '"') j++;
        j++;
      }
      i = j < lineEnd ? j + 1 : i + 1;
    } else i++;
  }
  return out;
}

function markupComments(s) {
  const out = [];
  let i = s.indexOf('<!--');
  while (i >= 0) {
    const e = s.indexOf('-->', i + 4);
    const end = e < 0 ? s.length : e + 3;
    out.push({ start: i, end });
    i = s.indexOf('<!--', end);
  }
  return out;
}

// ---- The keep-list (pstack Comment Sicko): what a comment may be. Everything else is cut.
const SUPPRESSION =
  /^[\s*/#-]*(?:(?:oxlint|eslint)-disable|@ts-(?:expect-error|ignore|nocheck)\b|biome-ignore|noqa\b|type:\s*ignore|shellcheck\s+disable|c8\s+ignore|v8\s+ignore|istanbul\s+ignore|prettier-ignore|deno-lint-ignore)/u;
const DIRECTIVE =
  /^[\s*/#-]*(?:(?:oxlint|eslint)-(?:enable|env|globals?)|[@#]__(?:PURE|NO_SIDE_EFFECTS|INLINE|NOINLINE|KEY)__|@vite-|[#@]\s*source(?:Mapping)?URL|webpack[A-Z]|@jsx|\/?\s*<reference\b|#(?:end)?region\b|@(?:vitest|jest)-environment\b|@ts-check\b|@refresh\b|falls?\s?through\b|#\s*sourceMappingURL|@license\b|@preserve\b|syntax=|yaml-language-server:|look-drift-allow:|shape-not-a-call:|Catches:|regression:|quarantine:|@generated\b|rustfmt::|language=|(?:World|Market|Stack|Source|volt-room|tooling-tests):|[a-z]+(?:-[a-z]+)*-(?:ok|allow|exempt):)/u;
// A constraint forced by a vendor, platform or protocol we can't change, which code can't say: the comment opens with it.
const EXTERNAL = /^[\s*/#-]*External:/u;
// An owner setting's doc block is the owner settings list's source (tooling/scripts/owner-settings.mjs scanEnvFile).
const OWNER_SETTING_FILE = /(?:^|\/)src\/env\.ts$/u;
const OWNER_SETTING = /NO DEFAULT|Never invent|_unset/u;
// scanEnvFile reads only the block straight above a setting's name; one above nothing describes no setting.
const SETTING_NEXT = /^\s*\n\s*[A-Z][A-Z0-9_]*\s*:/u;
// A crate's `//!` header is its row in the services map (tooling/scripts/services-map.mjs rustPurpose).
const CRATE_LIB = /^crates\/[^/]+\/src\/lib\.rs$/u;
// tooling/ci/test-diff-guard.mjs counts these words as assertions on any line of a test file, comments too.
const TEST_FILE = /\.(?:test|spec|pw)\.[cm]?[jt]sx?$/u;
const GUARD_ASSERT = /\b(?:expect(?:\.\w+)?|assert(?:\.\w+)?|t\.(?:is|equal|deepEqual|throws|true|false|truthy|falsy))\s*\(/u;
const LICENCE = /\b(?:SPDX-License-Identifier|Copyright\s+(?:\(c\)|©|\d{4})|Licensed under|MIT License|Apache License)/iu;
const FLOOR_8_TEST_LABEL = /^[\s*/#-]*(?:LOCAL TEST|SMOKE RIG ONLY)\b/u;
const LINK = /https?:\/\//u;
// In a JS file a JSDoc type tag is a type the checker reads, not prose.
const JS_TYPE = /@(?:type|typedef|param\s*\{|returns?\s*\{|template|callback|satisfies|import|implements|extends|enum|this|overload)\b/u;
// A surprise the comment explains instead of the code: listed as MUST KILL, fixed by rename, type or redesign, not cut blind.
export const SURPRISE =
  /\b(?:work-?around|for now|temporar(?:y|ily)|do not remove|don'?t remove|DO NOT|IMPORTANT|WARNING|HACK|FIXME|TODO|XXX|kludge|careful|gotcha|on purpose|intentional(?:ly)?)\b/u;

/** Why a comment stays, or null when it is cut: 'suppression' | 'directive' | 'licence' | 'link' | 'frozen'. */
function keepOf(path, body, { hashbang = false, frozen = false } = {}) {
  if (hashbang || body.startsWith('#!') || body.startsWith('/*!')) return 'directive';
  if (frozen || FROZEN.test(path)) return 'frozen';
  if (SUPPRESSION.test(body)) return 'suppression';
  if (DIRECTIVE.test(body)) return 'directive';
  if (LICENCE.test(body)) return 'licence';
  if (EXTERNAL.test(body)) return 'external';
  if (FLOOR_8_TEST_LABEL.test(body)) return 'label';
  if (CRATE_LIB.test(path) && body.startsWith('//!')) return 'directive';
  if (TEST_FILE.test(path) && GUARD_ASSERT.test(body)) return 'directive';
  if (LINK.test(body)) return 'link';
  if (/\.[cm]?jsx?$/u.test(path) && body.startsWith('/**') && JS_TYPE.test(body)) return 'type';
  if (path.endsWith('.rs') && /^\/\/[/!]\s*\x60\x60\x60/mu.test(body)) return 'doctest';
  return null;
}

// Files whose text is fixed by a tool: an applied migration is checksummed or replayed as written; vendored code is theirs.
// Journeys are judged as written (their World, Market and Source lines are read). A golden, fixture or snapshot file is
// compared byte for byte.
const FROZEN =
  /(?:^|\/)(?:drizzle|migrations)\/|(?:^|\/)(?:vendor|vendored|third_party|patches|fixtures|__fixtures__|__snapshots__|testdata)\/|^apps\/customer\/tests\/real-app\/|\.journey\.[cm]?[jt]sx?$|\.golden(?:\/|\.)/u;
// A file a tool writes says so near its top; its next run would put every cut comment back.
const GENERATED = /(?:generated by|do not edit|@generated|auto-?generated)/iu;

/** True when the file's text is fixed by something other than its author. */
function frozenFile(path, text) {
  return FROZEN.test(path) || GENERATED.test(text.slice(0, 600));
}

/** Whole-line line comments of one kind on adjacent lines read as one comment: kept or cut whole, never leaving half a
 *  sentence or a doctest's fences without its body. */
function runsOf(text, cs) {
  const out = [];
  const kind = (c) => {
    const ls = text.lastIndexOf('\n', c.start - 1) + 1;
    if (!/^[ \t]*$/u.test(text.slice(ls, c.start))) return null;
    const m = /^(?:\/\/[/!]?|#|--)/u.exec(text.slice(c.start, c.start + 3));
    return m && !c.hashbang && !text.startsWith('#!', c.start) ? m[0] : null;
  };
  let prevKind = null;
  for (const c of cs) {
    const k = kind(c);
    const last = out.at(-1);
    if (k && k === prevKind && /^[ \t]*\n[ \t]*$/u.test(text.slice(last.end, c.start))) {
      last.end = c.end;
      last.parts.push(c);
    } else out.push({ ...c, parts: [c] });
    prevKind = k;
  }
  return out;
}

/** Each comment with its lines and class. */
export function classify(path, text, comments = commentsOf(path, text)) {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const lineOf = (pos) => {
    let lo = 0,
      hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const frozen = frozenFile(path, text);
  return runsOf(text, comments).map((c) => {
    const body = text.slice(c.start, c.end);
    const first = lineOf(c.start);
    const last = lineOf(Math.max(c.start, c.end - 1));
    const owner =
      OWNER_SETTING_FILE.test(path) &&
      body.startsWith('/**') &&
      OWNER_SETTING.test(body) &&
      SETTING_NEXT.test(text.slice(c.end, c.end + 200));
    const keep =
      (owner ? 'directive' : null) ??
      keepOf(path, body, { ...c, frozen }) ??
      c.parts.map((p) => keepOf(path, text.slice(p.start, p.end), { ...p, frozen })).find(Boolean) ??
      null;
    return { start: c.start, end: c.end, hashbang: c.hashbang, first, last, keep };
  });
}

export function unkept(path, text, comments) {
  const cs = classify(path, text, comments);
  return cs.filter((c, i) => {
    if (c.keep) return false;
    for (let j = i + 1; j < cs.length && /^\s*$/u.test(text.slice(cs[j - 1].end, cs[j].start)); j++) {
      if (cs[j].keep === 'suppression') return false;
      if (cs[j].keep) break;
    }
    return true;
  });
}
