import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FILES = [
  'academy-enrolment-desk.tsx',
  'academy-moderation-desk.tsx',
  'academy-team-desk.tsx',
  '../app/(console)/academy-ops/programmes/learners/page.tsx',
  '../app/(console)/academy-ops/catalogue/analytics/page.tsx',
  'launch-issuers/issuer-lens.tsx',
  'launch-sequence.tsx',
  'launch-issuers/launch-draft-form.tsx',
  '../app/(console)/ledger/treasury/page.tsx',
  'agents-alerts-desk.tsx',
  'agents-log-desk.tsx',
  'campaigns-builder.tsx',
  'campaigns-payouts.tsx',
  'trade-ops/accounts-side-by-side.tsx',
  'token-governance/governance-panel.tsx',
  'support-queue-filters.tsx',
  '../app/(console)/trade-ops/audit/page.tsx',
];

const KIT_CLASS: Record<string, string> = { input: 'adm-input', select: 'adm-select', textarea: 'adm-textarea', button: 'adm-btn' };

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
  for (const m of text.matchAll(/<(input|select|textarea|button)(?=[\s/>])/g)) {
    const tag = m[1]!;
    const open = text.slice(m.index!, tagEnd(text, m.index!) + 1);
    if (/\btype="(checkbox|radio|hidden)"/.test(open)) continue;
    const line = text.slice(0, m.index!).split('\n').length;
    const cls = /\bclassName="([^"]*)"/.exec(open)?.[1]?.split(/\s+/) ?? [];
    if (tag === 'button') {
      if (!cls.includes('adm-btn')) found.push(`${file}:${line} <button> has no adm-btn`);
      continue;
    }
    if (!cls.includes(KIT_CLASS[tag]!)) found.push(`${file}:${line} <${tag}> has no ${KIT_CLASS[tag]}`);
    const before = text.slice(0, m.index!).trimEnd();
    const label = before.lastIndexOf('<label');
    const field = before.endsWith('</label>') && before.slice(0, label).trimEnd().endsWith('className="adm-field">');
    if (!field) found.push(`${file}:${line} <${tag}> is not the control of an adm-field with its label above it`);
  }
  return found;
}

describe('console rooms draw the console kit fields and buttons (#11424, #11846)', () => {
  for (const file of FILES) {
    it(file, () => {
      expect(bareControls(file)).toEqual([]);
    });
  }
});
