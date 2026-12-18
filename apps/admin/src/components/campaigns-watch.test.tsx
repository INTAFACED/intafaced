import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { WatchOverview } from '@intafaced/contracts/campaigns-watch';
import { CampaignsWatch } from './campaigns-watch';

const overview: WatchOverview = {
  asOf: '2026-11-29T00:00:00.000Z',
  kpis: { running: 0, live: 0, participants: 0, vouchersIssued: 0, vouchersClaimed: 0, redemptions: 0 },
  budgets: [],
  trend: [],
  top: [],
  campaigns: [],
  alerts: [
    {
      kind: 'budget_low',
      title: 'Budget running low',
      threshold: null,
      setting: 'CAMPAIGNS_ALERT_BUDGET_LEFT_PERCENT',
      enabled: false,
      firing: [],
    },
  ],
};

describe('campaign watch before hydration (J-campaigns-17)', () => {
  it('serves every control inside a disabled fieldset, so no click is lost before React runs the page', () => {
    const html = renderToStaticMarkup(<CampaignsWatch initial={{ kind: 'overview', answer: { ok: true, data: overview } }} />);
    const open = html.match(/<fieldset[^>]*data-testid="watch-controls"[^>]*>/)?.[0];
    expect(open, html.slice(0, 400)).toBeDefined();
    expect(open).toMatch(/\sdisabled=""/);
    const inside = html.slice(html.indexOf(open!), html.lastIndexOf('</fieldset>'));
    expect(inside).toContain('Switch on: Budget running low');
    expect(inside).toContain('Refresh');
  });
});
