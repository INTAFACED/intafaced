import { isValidElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Campaign } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignBuilder } from './campaigns-builder';

vi.mock('react', async (actual) => ({
  ...(await actual<typeof import('react')>()),
  useState: <T,>(initial: T | (() => T)) => [typeof initial === 'function' ? (initial as () => T)() : initial, () => {}],
  useEffect: () => {},
  useSyncExternalStore: <T,>(_subscribe: unknown, _get: () => T, getServer: () => T) => getServer(),
  useCallback: <F,>(f: F) => f,
}));
const sent = vi.hoisted(() => [] as unknown[]);
vi.mock('@/lib/campaigns-ops/builder-browser', () => ({
  postCampaignChange: async (change: unknown) => {
    sent.push(change);
    return { ok: false, title: 'TEST', body: 'TEST', next: 'TEST', code: null, changed: 'no' };
  },
  fetchCampaignDetail: async () => null,
}));

const stored = (startsAt: string, endsAt: string | null): Campaign => ({
  id: 'cmp_1',
  name: 'TEST',
  type: 'task',
  state: 'draft',
  revision: 1,
  rules: 'r',
  startsAt,
  endsAt,
  timeZone: 'Europe/London',
  timeZoneBlank: false,
  windows: { weekdays: null, hours: null },
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDT', limit: '1000', left: '1000' },
  reward: { asset: 'USDT', amount: '10' },
  tasks: null,
  createdBy: 'a',
  submittedBy: null,
  approvedBy: null,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  pendingChange: null,
  earning: [],
});

function formOf(node: ReactNode): { onSubmit: (e: unknown) => void; 'data-testid': string } | null {
  if (Array.isArray(node)) return node.map(formOf).find(Boolean) ?? null;
  if (!isValidElement(node)) return null;
  const props = node.props as { onSubmit?: unknown; children?: ReactNode };
  if (node.type === 'form' && typeof props.onSubmit === 'function') return props as never;
  return formOf(props.children);
}

async function resave(startsAt: string, endsAt: string | null) {
  sent.length = 0;
  const campaign = stored(startsAt, endsAt);
  const view = { asOf: '2026-10-01T00:00:00.000Z', campaign: { kind: 'ok', data: campaign }, gate: null, platformTimeZone: null };
  const form = formOf(CampaignBuilder({ initial: view as never, platformTimeZone: null, me: 'a' }));
  expect(form?.['data-testid']).toBe('campaign-step-time');
  form!.onSubmit({ preventDefault: () => {} });
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  const { definition } = sent[0] as { definition: { startsAt: string | null; endsAt: string | null } };
  return { startsAt: definition.startsAt, endsAt: definition.endsAt };
}

describe('a campaign window across the autumn clock change, saved again untouched (#11923)', () => {
  it('keeps a 20-minute window from the first pass of the repeated hour into the second', async () => {
    expect(await resave('2026-10-25T00:50:00.000Z', '2026-10-25T01:10:00.000Z')).toEqual({
      startsAt: '2026-10-25T00:50:00.000Z',
      endsAt: '2026-10-25T01:10:00.000Z',
    });
  });

  it('keeps a window inside the first pass on the first pass', async () => {
    expect(await resave('2026-10-25T00:10:00.000Z', '2026-10-25T00:50:00.000Z')).toEqual({
      startsAt: '2026-10-25T00:10:00.000Z',
      endsAt: '2026-10-25T00:50:00.000Z',
    });
  });

  it('keeps a blank end blank', async () => {
    expect(await resave('2026-10-25T00:50:00.000Z', null)).toEqual({ startsAt: '2026-10-25T00:50:00.000Z', endsAt: null });
  });
});
