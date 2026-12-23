import type { DeskSpec } from './types';

const COMMON_SECTION_IDS = ['overview', 'items', 'failures', 'limits', 'halt', 'approvals', 'audit', 'exports'] as const;
export type CommonSectionId = (typeof COMMON_SECTION_IDS)[number];

const COMMON_SECTION_TITLES: Readonly<Record<CommonSectionId, string>> = {
  overview: 'Overview',
  items: 'Items',
  failures: 'Failures',
  limits: 'Limits',
  halt: 'Halt',
  approvals: 'Approvals',
  audit: 'Audit',
  exports: 'Exports',
};

export type CommonDeskId = 'bank';

export const DESK_SECTION_UNWIRED = 'ops.desk_section_unwired';

export interface CommonLink {
  readonly href: string;
  readonly label: string;
}

export interface WiredFill {
  readonly kind: 'wired';
  readonly note: string;
  readonly sections: readonly string[];
  readonly links?: readonly CommonLink[];
}
export interface UnwiredFill {
  readonly kind: 'unwired';
  readonly blocker: string;
  readonly links?: readonly CommonLink[];
}
export type CommonFill = WiredFill | UnwiredFill | { readonly kind: 'exports' };

export type CommonSectionSet = Readonly<Record<CommonSectionId, CommonFill>>;

const wired = (note: string, sections: readonly string[], links?: readonly CommonLink[]): WiredFill => ({
  kind: 'wired',
  note,
  sections,
  ...(links ? { links } : {}),
});
const unwired = (blocker: string, links?: readonly CommonLink[]): UnwiredFill => ({
  kind: 'unwired',
  blocker,
  ...(links ? { links } : {}),
});
const EXPORTS: CommonFill = { kind: 'exports' };

const killLink = (module: string, label: string): CommonLink => ({ href: `/#module=${module}`, label });

const COMMON_SECTION_SETS: Readonly<Record<CommonDeskId, CommonSectionSet>> = {
  bank: {
    overview: wired('Whether svc-bank answers.', ['service']),
    items: wired('The earn pools and one customer’s balances, each from svc-bank.', ['pools', 'customer-balances']),
    failures: unwired('svc-bank keeps no operator list of failures for this desk. One customer’s payments and cards are on their record.'),
    limits: unwired('svc-bank has no operator read of the published personal transfer limits, so this desk cannot show them.'),
    halt: wired(
      'Stop the bank at the edge with a second founder, or stop one person or business from using it.',
      ['freezes'],
      [killLink('bank', 'Bank kill switch (two founders)')],
    ),
    approvals: wired('The two-founder card freeze.', ['cards']),
    audit: unwired(
      'svc-bank has no operator audit read, so who did what on this desk cannot be listed here. Kill-switch changes for the bank are audited on the edge and shown on the module board.',
      [killLink('bank', 'Bank on the module board')],
    ),
    exports: EXPORTS,
  },
};

export interface ResolvedCommonSection {
  readonly id: CommonSectionId;
  readonly title: string;
  readonly fill: WiredFill | UnwiredFill;
}

function exportableSections(desk: DeskSpec | null): string[] {
  return desk ? desk.sections.filter((s) => s.reads.some((r) => r.shape === 'list')).map((s) => s.id) : [];
}

export function resolveCommonSections(setId: CommonDeskId, desk: DeskSpec | null): ResolvedCommonSection[] {
  const known = new Set(desk?.sections.map((s) => s.id) ?? []);
  return COMMON_SECTION_IDS.map((id) => {
    const raw = COMMON_SECTION_SETS[setId][id];
    let fill: WiredFill | UnwiredFill;
    if (raw.kind === 'exports') {
      const sections = exportableSections(desk);
      fill =
        sections.length > 0
          ? wired(
              'Every list here that loaded rows has an Export CSV of exactly the rows shown, with the read time in the file name. A list that failed or came back empty has nothing to export.',
              sections,
            )
          : unwired('This desk has no list to export.');
    } else {
      fill = raw;
    }
    if (fill.kind === 'wired') {
      for (const s of fill.sections)
        if (!known.has(s)) throw new Error(`${setId}.${id} names desk section "${s}", which the desk does not have`);
    }
    return { id, title: COMMON_SECTION_TITLES[id], fill };
  });
}
