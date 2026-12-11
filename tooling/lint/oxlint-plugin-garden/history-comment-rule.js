//   [workaround]      a workaround or hack with no link to the outside issue that forces it.

const PRODUCT = /(?:^|\/)(?:apps|services|packages|sdks|sites|plugins)\//u;
const VENDORED = /\/(?:vendor|vendored|node_modules)\//u;
const DIRECTIVE = /^\s*(?:(?:oxlint|eslint)-|@ts-|prettier-ignore|biome-ignore|c8 |istanbul |#(?:end)?region)/u;

const OWNER = String.raw`(?:project-state(?:'s)?\s+)?OWNER(?:\.md)?(?:\s+item)?\s+\d+(?:\s*\(\d+[a-z]?\))?`;
const STATE_REF = String.raw`project-state(?:\s+(?:#\d+|row\s+d\d+|issue\s+#?\d+))?`;
const PRIVATE = new RegExp(String.raw`\bOWNER(?:\.md)?(?:\s+item)?\s+\d+|\bproject-state\b|DEFINITIVE_BUILD`, 'u');
const BARE_REF = String.raw`(?<![\w/&#-])#[1-9]\d{2,4}(?![\w-])`;
const HISTORY_WORDS = /\b(?:formerly|used to be)\b/iu;
const WORKAROUND = /(?<!\bnot an? )\b(?:work-?arounds?|hacks?|hacky|kludge)\b/iu;
const LINK = /https?:\/\/|[\w.-]+\/[\w.-]+#\d+/u;
const CODE_SPAN = /`[^`\n]*`/gu;
const TEST_MARKER = /^\s*(?:regression|quarantine):/u;

const bareRef = () => new RegExp(BARE_REF, 'u');
const outsideSpans = (text) => text.replace(CODE_SPAN, '');

export function kindOf(text) {
  if (DIRECTIVE.test(text)) return null;
  const prose = outsideSpans(text);
  if (PRIVATE.test(prose)) return 'private-record';
  if (!TEST_MARKER.test(text) && (bareRef().test(prose) || HISTORY_WORDS.test(prose))) return 'history';
  if (WORKAROUND.test(prose) && !LINK.test(prose)) return 'workaround';
  return null;
}

const MESSAGES = {
  'private-record':
    "[private-record] this comment cites a record readers of this public code cannot open (an OWNER number or project-state): say the rule it stands for in the code's own words, or drop it; the PR carries the citation",
  history:
    '[history] this comment tells history (a PR or issue number, "formerly", "used to be"): git keeps that; say what the code does now, or drop it',
  workaround: '[workaround] this comment justifies a workaround: fix the cause, or link the outside issue (a URL) that forces it',
};

const CITE = String.raw`(?:${OWNER}|${STATE_REF}|${BARE_REF})`;
const CITES = String.raw`${CITE}(?:\s*[,;]\s*${CITE})*`;
const REWRITES = [
  [new RegExp(String.raw`[ \t]*\(${CITES}\)`, 'gu'), ''],
  [new RegExp(String.raw`[ \t]*[,;][ \t]*${CITES}(?=\))`, 'gu'), ''],
  [new RegExp(String.raw`(\()${CITES}[ \t]*[,;:][ \t]*`, 'gu'), '$1'],
  [new RegExp(String.raw`([,;][ \t]*)${CITES}[ \t]*[,;:][ \t]*`, 'gu'), '$1'],
];

export function fixText(text) {
  let out = text;
  for (const [re, to] of REWRITES) out = out.replace(re, to);
  if (out === text || kindOf(out) !== null) return null;
  return out;
}

const noHistoryComment = {
  meta: {
    type: 'suggestion',
    fixable: 'code',
    docs: { description: 'Product comments say what the code does now: no private records, history or workaround sermons.' },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!PRODUCT.test(file) || VENDORED.test(file)) return {};
    const sourceCode = context.sourceCode;
    return {
      Program() {
        for (const c of sourceCode.getAllComments()) {
          const kind = kindOf(c.value);
          if (!kind) continue;
          const fixed = fixText(c.value);
          const open = 2;
          const close = c.type === 'Block' ? 2 : 0;
          context.report({
            loc: c.loc,
            message: MESSAGES[kind],
            ...(fixed === null ? {} : { fix: (fixer) => fixer.replaceTextRange([c.start + open, c.end - close], fixed) }),
          });
        }
      },
    };
  },
};

export const historyCommentRules = { 'no-history-comment': noHistoryComment };
