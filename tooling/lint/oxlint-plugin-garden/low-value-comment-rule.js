// garden/no-low-value-comment: a comment in product code says why. A finding is a comment that only divides sections,
// repeats the name below it, keeps commented-out code, carries an unlinked TODO, or restates a TypeScript type in JSDoc.
// Ported from t3code's no-low-value-comments (pingdotgg/t3code@8182e53, MIT), without its four-line cap; consecutive
// `//` lines at one indent read as one comment. A PR or issue number is garden/no-history-comment's. Tests are not judged.
// `oxlint --fix` deletes a divider or a repeated name; a TODO needs words.

const PRODUCT = /(?:^|\/)(?:apps|services|packages|sdks|sites|plugins)\//u;
const VENDORED = /\/(?:vendor|vendored|node_modules)\//u;
const TEST_FILE = /(?:^|\/)(?:tests?|testing|__tests__|fixtures)\/|\.(?:test|spec|pw|testkit)\.[cm]?[jt]sx?$/u;
const TS_FILE = /\.[cm]?tsx?$/u;

const DIRECTIVE =
  /^[\s*]*(?:(?:oxlint|eslint)-|@ts-|prettier-ignore|biome-ignore|c8 |v8 ignore|istanbul |#(?:end)?region\b|[@#]__PURE__|@vite-ignore|webpack[A-Z]|@jsx|\/\s*<reference\b)|look-drift-allow:/u;
const DIVIDER_LINE = /^(?:[-=*#~_/+─━═]{3,}.*|.*[-=*#~_─━═]{3,})$/u;
const TASK_MARKER = /\b(?:TODO|FIXME|XXX|HACK)\b/u;
const TASK_LINK = /#\d+|https?:\/\//u;
const JSDOC_TYPE = /^@(?:param|returns?|type|typedef)\s+\{/u;
const EMPTY_JSDOC_TAG = /^@(?:param(?:\s+\[?[\w$.]+\]?)?|returns?)$/u;
const COMMENTED_CODE =
  /^(?:(?:(?:const|let|var)\s+[\w${}[\], ]+=.*|import\s.+\sfrom\s+["'].+["']|(?:await\s+|return\s+)?[\w$.]+\(.*\)|[\w$.[\]]+\s*=\s*.+);|(?:if|for|while|switch)\s*\(.*\)\s*\{|\}(?:\s*else\s*\{)?)$/u;
const DECLARATION =
  /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:static\s+)?(?:readonly\s+)?(?:(?:const|let|var|function\*?|class|interface|type|enum)\s+)?([A-Za-z_$][\w$]*)\s*[?!]?\s*[:=(<{]/u;
const FILLER = new Set(
  'a an the of for to in on at by with from and or is are be this that it its as get set return create new current value given whether'.split(
    ' ',
  ),
);

const stem = (word) => (word.length > 3 ? word.replace(/([^s])s$/u, '$1') : word);
const words = (text) =>
  (text.toLowerCase().match(/[a-z0-9]+/gu) ?? [])
    .filter((w) => !FILLER.has(w))
    .map(stem)
    .filter((w) => !FILLER.has(w));
const identifierWords = (name) => words(name.replace(/([a-z0-9])([A-Z])/gu, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2'));
const commentLines = (c) =>
  c.value
    .split('\n')
    .map((line) => line.replace(/^\s*\*?\s?/u, '').trim())
    .filter((line) => line !== '');

/** Consecutive `//` comments at one indent, read as one comment. */
export function commentGroups(comments) {
  const groups = [];
  for (const c of comments) {
    const prev = groups.at(-1)?.comments.at(-1);
    if (
      c.type === 'Line' &&
      prev?.type === 'Line' &&
      prev.loc.end.line === c.loc.start.line - 1 &&
      prev.loc.start.column === c.loc.start.column
    ) {
      groups.at(-1).comments.push(c);
      groups.at(-1).lines.push(...commentLines(c));
    } else {
      groups.push({ comments: [c], lines: commentLines(c) });
    }
  }
  return groups;
}

const DECORATION = /[-=*#~_/+─━═]{3,}/gu;
const isDivider = (line) => DIVIDER_LINE.test(line);
const stripDecoration = (line) => line.replace(DECORATION, ' ').replace(/\s+/gu, ' ').trim();

/** [from, to] that removes the comment span [start, end] with its line when nothing else is on it, and its `{ }` in JSX. */
function removal(text, start, end) {
  let from = start;
  let to = end;
  const lineStart = text.lastIndexOf('\n', from - 1) + 1;
  let lineEnd = text.indexOf('\n', to);
  if (lineEnd === -1) lineEnd = text.length;
  const before = text.slice(lineStart, from);
  const after = text.slice(to, lineEnd);
  if (/^\s*\{\s*$/u.test(before) && /^\s*\}\s*$/u.test(after)) return [lineStart, Math.min(lineEnd + 1, text.length)];
  if (/^\s*$/u.test(before) && /^\s*$/u.test(after)) return [lineStart, Math.min(lineEnd + 1, text.length)];
  while (from > lineStart && /[ \t]/u.test(text[from - 1])) from -= 1;
  if (/^\s*$/u.test(after)) to = lineEnd;
  return [from, to];
}

/** The fix for a group's finding: [from, to, replacement], or null when it needs words, not a script. */
export function fixFor(group, message, text) {
  const { comments } = group;
  const first = comments[0];
  const last = comments.at(-1);
  if (message.startsWith('Drop the comment') || message.startsWith('Delete commented-out')) {
    const [from] = removal(text, first.start, first.end);
    const [, to] = removal(text, last.start, last.end);
    return [from, to, ''];
  }
  if (!message.startsWith('Drop the section divider')) return null;
  if (first.type === 'Line') {
    const content = comments.filter((c) => !isDivider(c.value.trim()) && c.value.trim() !== '');
    if (content.length === 0) {
      const [from] = removal(text, first.start, first.end);
      const [, to] = removal(text, last.start, last.end);
      return [from, to, ''];
    }
    const lineStart = (c) => text.lastIndexOf('\n', c.start - 1) + 1;
    if (comments.some((c) => text.slice(lineStart(c), c.start).trim() !== '')) return null;
    let keep = comments.filter((c) => !isDivider(c.value.trim()));
    while (keep.length && keep[0].value.trim() === '') keep = keep.slice(1);
    while (keep.length && keep.at(-1).value.trim() === '') keep = keep.slice(0, -1);
    const from = lineStart(first);
    const indent = text.slice(from, first.start);
    return [from, last.end, keep.map((c) => `${indent}//${c.value}`).join('\n')];
  }
  if (!first.value.includes('\n')) {
    const [from, to] = removal(text, first.start, first.end);
    return [from, to, ''];
  }
  const lines = first.value.split('\n');
  const out = [];
  for (const [i, line] of lines.entries()) {
    const body = line.replace(/^\s*\*?\s?/u, '').trim();
    if (!isDivider(body)) {
      out.push(line);
      continue;
    }
    const words = stripDecoration(body);
    const edge = i === 0 || i === lines.length - 1;
    if (words === '') {
      if (edge) out.push(line.slice(0, line.length - line.trimStart().length) + (i === 0 && line.trimStart().startsWith('*') ? '*' : ''));
      continue;
    }
    out.push(line.replace(body, words));
  }
  const value = out.join('\n');
  if (value.replace(/[\s*]/gu, '') === '') {
    const [from, to] = removal(text, first.start, first.end);
    return [from, to, ''];
  }
  return [first.start + 2, first.end - 2, value];
}

/** The finding's message for one comment group, or undefined when it is kept. */
export function problem({ comments, lines }, { isTypeScript, nextLine }) {
  const text = comments.map((c) => c.value).join('\n');
  if (lines.length === 0 || comments.some((c) => DIRECTIVE.test(c.value))) return undefined;
  const isLine = comments[0].type === 'Line';
  if (lines.some((l) => DIVIDER_LINE.test(l)))
    return "Drop the section divider; split the file or let the code's structure show the grouping.";
  if (TASK_MARKER.test(text) && !TASK_LINK.test(text)) return 'Link the issue that tracks this, or drop the marker.';
  if (isTypeScript && lines.some((l) => JSDOC_TYPE.test(l))) return 'Drop the JSDoc type; TypeScript already has it.';
  if (lines.some((l) => EMPTY_JSDOC_TAG.test(l))) return 'Drop the JSDoc tag that has no description.';
  if (isLine && lines.every((l) => COMMENTED_CODE.test(l))) return 'Delete commented-out code; git keeps the history.';
  if (!lines.some((l) => l.startsWith('@'))) {
    const name = DECLARATION.exec(nextLine ?? '')?.[1];
    const content = words(lines.join(' '));
    if (name !== undefined && content.length > 0 && content.length <= 6) {
      const nameWords = new Set(identifierWords(name));
      if (content.every((w) => nameWords.has(w))) return 'Drop the comment; it only repeats the name below it. Say why, or say nothing.';
    }
  }
  return undefined;
}

const noLowValueComment = {
  meta: {
    type: 'suggestion',
    fixable: 'code',
    docs: { description: 'A comment in product code says why: no dividers, repeated names, commented-out code or unlinked TODOs.' },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!PRODUCT.test(file) || VENDORED.test(file) || TEST_FILE.test(file)) return {};
    const isTypeScript = TS_FILE.test(file);
    return {
      Program() {
        const { sourceCode } = context;
        for (const group of commentGroups(sourceCode.getAllComments())) {
          const last = group.comments.at(-1);
          const message = problem(group, { isTypeScript, nextLine: sourceCode.lines[last.loc.end.line] });
          if (message === undefined) continue;
          const fix = fixFor(group, message, sourceCode.text);
          context.report({
            loc: { start: group.comments[0].loc.start, end: last.loc.end },
            message,
            ...(fix === null ? {} : { fix: (fixer) => fixer.replaceTextRange([fix[0], fix[1]], fix[2]) }),
          });
        }
      },
    };
  },
};

export const lowValueCommentRules = { 'no-low-value-comment': noLowValueComment };
