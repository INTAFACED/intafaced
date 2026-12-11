import { describe, expect, it } from 'vitest';
import { MARKET_RULE_WORDS, futuresVenueCopy } from './venue-copy';

const PROTECTION =
  /\b(?:protect\w*|guarantee\w*|safe\w*|insur\w*|no liquidation|never liquidat\w*|we (?:pause|halt|stop|hold|freeze)\w*|covered|secured?)\b/i;



describe('the futures desk: a market’s published rules (J-derivatives-21)', () => {


  it('claims no protection of its own in the words around the venue’s rules', () => {
    const { t } = futuresVenueCopy.forLocale('en');
    for (const key of Object.keys(MARKET_RULE_WORDS) as Array<keyof typeof MARKET_RULE_WORDS>) {
      const words = t(key, {
        symbol: 'XAU-PERP',
        name: 'TEST',
        venue: 'TEST venue',
        rule: '',
        home: 'TEST home',
        times: '2',
        size: '3',
        cap: '500',
        base: 'XSTD',
        at: '2026-11-12T09:00:00.000Z',
        price: '101',
        ratio: '2',
        reopened: '2026-11-12T09:00:00.000Z',
        count: '100',
        window: '60 seconds',
      });
      expect(words, key).not.toMatch(PROTECTION);
    }
    expect(t('Not published')).toBe('not published by this venue');
    expect(t('rate_edge', { count: '100', window: t('window_seconds', { count: '60' }) })).toBe(
      'This venue publishes no order rate limit, so the INTAFACED edge limit applies: 100 requests per 60 seconds from one address',
    );
    expect(t('rate_edge', { count: 1, window: t('window_seconds', { count: 1 }) })).toBe(
      'This venue publishes no order rate limit, so the INTAFACED edge limit applies: 1 request per 1 second from one address',
    );
    expect(t('rate_edge_off')).toMatch(/no limit of ours applies/);
    expect(t('Feed stale notice', { venue: 'V', symbol: 'XAU-PERP', rule: 'R' })).toBe(
      'V reports the XAU-PERP price feed stale. The venue’s own rule: R',
    );
    expect(t('Off-hours notice', { venue: 'V', home: 'H', symbol: 'XSTK-PERP', rule: 'R' })).toBe(
      'V reports H closed: XSTK-PERP is in the venue’s off-hours mode. The venue’s own rule: R',
    );
    expect(t('Open interest cap value', { cap: '500', base: 'XSTD' })).toBe('At most 500 XSTD open, set by its deployer');
    expect(t('Market margin note', { name: 'M', symbol: 'XSTD-PERP' })).not.toMatch(PROTECTION);
  });
});
