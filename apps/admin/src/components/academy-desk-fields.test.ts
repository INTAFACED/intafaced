import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// intafaced#11424: the academy ops desks drew bare browser inputs, selects and textareas, with their labels pressed
// right up against them, because the controls carried no console kit class and sat inside a bare <label>. Each text
// control in these rooms must be the kit's own (`adm-input`, `adm-select`, `adm-textarea`) and sit in an `adm-field`,
// whose label is drawn above it. Checkboxes and radios keep their native look.
const FILES = [
  'academy-enrolment-desk.tsx', // programmes/enrolment, programmes/mail, catalogue/reports
  'academy-moderation-desk.tsx', // catalogue/moderation
  'academy-team-desk.tsx', // ambassadors/roles
  '../app/(console)/academy-ops/programmes/learners/page.tsx',
  '../app/(console)/academy-ops/catalogue/analytics/page.tsx',
];

const KIT_CLASS: Record<string, string> = { input: 'adm-input', select: 'adm-select', textarea: 'adm-textarea' };

/** The end of a JSX opening tag that starts at `from`: the first `>` outside braces and quotes. */
function tagEnd(text: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return i;
  }
  return text.length;
}

function bareControls(file: string): string[] {
  const text = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
  const found: string[] = [];
  for (const m of text.matchAll(/<(input|select|textarea)(?=[\s/>])/g)) {
    const tag = m[1]!;
    const open = text.slice(m.index!, tagEnd(text, m.index!) + 1);
    if (/\btype="(checkbox|radio|hidden)"/.test(open)) continue;
    const line = text.slice(0, m.index!).split('\n').length;
    const cls = /\bclassName="([^"]*)"/.exec(open)?.[1]?.split(/\s+/) ?? [];
    if (!cls.includes(KIT_CLASS[tag]!)) found.push(`${file}:${line} <${tag}> has no ${KIT_CLASS[tag]}`);
    // The kit's labelled field: <div className="adm-field"><label htmlFor=...>Words</label><control id=... /></div>.
    const before = text.slice(0, m.index!).trimEnd();
    const label = before.lastIndexOf('<label');
    const field = before.endsWith('</label>') && before.slice(0, label).trimEnd().endsWith('className="adm-field">');
    if (!field) found.push(`${file}:${line} <${tag}> is not the control of an adm-field with its label above it`);
  }
  return found;
}

describe('academy ops desks draw the console kit fields (#11424)', () => {
  for (const file of FILES) {
    it(file, () => {
      expect(bareControls(file)).toEqual([]);
    });
  }
});
