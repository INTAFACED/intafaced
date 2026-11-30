import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import CardFraudPreviewPage from '@/app/(console)/bank-ops/cards/fraud/page';
import type { Part } from '@/lib/part';
import { RailsDeskView } from './bank-rails/desk';
import { ServiceDeskView } from './bank-service/desk';
import { DisputeQueue } from './card-disputes/desk';
import { CardProgrammeDesk } from './card-programme/desk';

/**
 * Every bank ops room shows its page heading and, when svc-bank does not answer or refuses, the one refusal card
 * with its title line, never the service's words as plain body text.
 */
const fraud = vi.hoisted(() => ({ read: null as unknown }));
vi.mock('@/lib/founder-page', () => ({ requireFounderPage: async () => ({ accountId: 'TEST-founder' }) }));
vi.mock('@/lib/module-page-guard', () => ({ requireModulePage: () => undefined }));
vi.mock('@/lib/card-fraud/read', () => ({ readFraudPreview: async () => fraud.read }));

/** The fraud room is a server page that reads for itself: render it with the given part as svc-bank's answer. */
async function fraudPage(part: unknown) {
  fraud.read = part;
  return CardFraudPreviewPage();
}

const AT = '2026-11-30T12:00:00.000Z';
const down: Extract<Part<never>, { kind: 'failed' }> = {
  kind: 'failed',
  message: 'svc-bank did not answer.',
  code: null,
  notBuilt: false,
  forbidden: false,
};
const refused = { ...down, message: 'svc-bank did not accept the session.', code: 'bank.forbidden', forbidden: true };

const rooms = async (part: typeof down) =>
  [
    ['cards', 'Card programme', <CardProgrammeDesk key="c" asOf={AT} desk={part} query="" search={null} />],
    ['cards-disputes', 'Card disputes', <DisputeQueue key="d" asOf={AT} queue={part} state={null} />],
    ['cards-fraud', 'Card fraud risk', await fraudPage(part)],
    ['rails', 'Bank rails', <RailsDeskView key="r" desk={{ asOf: AT, salary: part }} />],
    ['service', 'Bank service: ramps and direct debits', <ServiceDeskView key="s" desk={{ asOf: AT, ramps: part, directDebits: part }} />],
  ] as const;

describe('bank ops rooms when svc-bank fails', () => {
  for (const [room, heading] of [
    ['cards', 'Card programme'],
    ['cards-disputes', 'Card disputes'],
    ['cards-fraud', 'Card fraud risk'],
    ['rails', 'Bank rails'],
    ['service', 'Bank service: ramps and direct debits'],
  ] as const) {
    it(`${room}: the page heading, then the refusal card with its title`, async () => {
      const node = (await rooms(down)).find(([r]) => r === room)![2];
      const out = renderToStaticMarkup(node);
      const head = out.search(new RegExp(`<h[12][^>]*>${heading.replace(/[:]/g, '\\$&')}`));
      expect(head, `${room} has no page heading "${heading}"`).toBeGreaterThanOrEqual(0);
      const card = out.indexOf('class="adm-callout" data-tone="danger" role="status"');
      expect(card, `${room} shows no refusal card`).toBeGreaterThan(head);
      const body = out.slice(card);
      expect(body).toMatch(/^[^]*?<strong>This part could not be read<\/strong><p>svc-bank did not answer\.<\/p>/);
      expect(body).toContain('Nothing is shown here rather than a guess.');
    });
  }

  for (const room of ['cards', 'cards-disputes', 'cards-fraud', 'rails', 'service'] as const) {
    it(`${room}: a refused session is a warning card titled "Access refused" with its code`, async () => {
      const node = (await rooms(refused)).find(([r]) => r === room)![2];
      const out = renderToStaticMarkup(node);
      expect(out).toContain('class="adm-callout" data-tone="warn" role="status"');
      expect(out).toContain('<strong>Access refused</strong><p>svc-bank did not accept the session.</p>');
      expect(out).toContain('Code: bank.forbidden');
    });
  }
});
