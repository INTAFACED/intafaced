import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Console rooms draw the kit's own controls: each text control is `adm-input`, `adm-select` or `adm-textarea` and sits
// in an `adm-field`, whose label is drawn above it, and each button is `adm-btn`. A bare browser control, a label fused
// to its control, or a raw or grey button fails here. Checkboxes and radios keep their native look.
const FILES = [
  'academy-enrolment-desk.tsx', // academy-ops: programmes/enrolment, programmes/mail, catalogue/reports
  'academy-moderation-desk.tsx', // academy-ops/catalogue/moderation
  'academy-team-desk.tsx', // academy-ops/ambassadors/roles
  '../app/(console)/academy-ops/programmes/learners/page.tsx',
  '../app/(console)/academy-ops/catalogue/analytics/page.tsx',
  'launch-issuers/issuer-lens.tsx', // launch
  'launch-sequence.tsx', // launch
  'launch-issuers/launch-draft-form.tsx', // launch/new
  '../app/(console)/ledger/treasury/page.tsx',
  'agents-alerts-desk.tsx', // more-ops/agents/alerts
  'agents-log-desk.tsx', // more-ops/agents/log
  'campaigns-builder.tsx', // more-ops/campaigns/builder
  'campaigns-payouts.tsx', // more-ops/campaigns/payouts
  'trade-ops/accounts-side-by-side.tsx', // trade-ops/accounts
  'token-governance/governance-panel.tsx', // more-ops/token
  'support-queue-filters.tsx', // support
  '../app/(console)/trade-ops/audit/page.tsx',
];

const KIT_CLASS: Record<string, string> = { input: 'adm-input', select: 'adm-select', textarea: 'adm-textarea', button: 'adm-btn' };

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
    // The kit's labelled field: <div className="adm-field"><label htmlFor=...>Words</label><control id=... /></div>.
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
