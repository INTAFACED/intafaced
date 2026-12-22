import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

const LIVE_ROOMS = [
  '/support',
  '/p2p/orders/:id',
  '/uc/ad',
  '/verification',
  '/uc/account',
  '/uc/safe',
  '/token',
  '/trade/futures',
  '/money/activity?tab=transfers',
  '/bank/transfers',
  '/uc/recharge',
  '/uc/recharge?asset=:id&network=:id',
  '/trade/copy?tab=follows',
  '/trade/bots/dca',
  '/agents/:id',
  '/agents/approvals',
  '/agents/runs/:id',
  '/p2p?makerId=:id',
  '/quant/strategies/:id',
  '/academy/rooms',
  '/trade/positions',
  '/trade/perps?symbol=:id',
  '/trade/spot/:id',
  '/wallet/venue',
];

const IA_SPEC_DETAIL_ROWS = ['/bank/loans/:id', '/trade/orders/:id', '/pay/request/:id', '/agents/sessions/:id'];

const UNCHANGED_EMITTERS = ['/trade/:id', '/markets/:id'];

const PINNED = new Set([...LIVE_ROOMS, ...IA_SPEC_DETAIL_ROWS, ...UNCHANGED_EMITTERS]);

const SOURCES = ['events.ts', 'market-halt-notice.ts', 'alerts/service.ts'];

function emittedHrefs(file: string): string[] {
  const source = readFileSync(join(here, file), 'utf8');
  const out: string[] = [];
  for (const match of source.matchAll(/\bhref:\s*(`[^`]*`|'[^']*')/g)) {
    const raw = match[1]!.slice(1, -1);
    out.push(raw.replace(/\$\{[^}]*\}/g, ':id'));
  }
  return out;
}

describe('emitted href targets', () => {
  for (const file of SOURCES) {
    it(`${file} emits only pinned targets`, () => {
      const hrefs = emittedHrefs(file);
      expect(hrefs.length).toBeGreaterThanOrEqual(1);
      if (file === 'events.ts') expect(hrefs.length).toBeGreaterThanOrEqual(15);
      for (const href of hrefs) expect(PINNED.has(href), `${file}: ${href}`).toBe(true);
    });
  }

  it('no emitter still targets a path that is not a room', () => {
    const all = SOURCES.flatMap(emittedHrefs);
    for (const dead of [
      '/p2p/trades/:id',
      '/settings/verification',
      '/profile/rank',
      '/token/stakes/:id',
      '/trade/futures/positions/:id',
    ]) {
      expect(all).not.toContain(dead);
    }
  });
});
