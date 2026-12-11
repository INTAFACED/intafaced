import { describe, expect, it } from 'vitest';
import { blockedFeatureFor, featureById, features, hiddenFeatureFor, isFeatureLive, isHiddenPath, tabHome } from './feature-registry';
import { findRoom, rooms } from './navigation';
import { matchPath } from './path-match';
import { menuItemWords, MOBILE_DOOR_ORDER, tabSpecs } from './menus';
import { shellCopy } from './shell-copy';

describe('feature registry (UI-SPEC 3.4)', () => {
  it('lists only real routes: every concrete registry path is a room', () => {
    for (const feature of features)
      for (const path of feature.paths) {
        const sample = path
          .split('?')[0]!
          .replace(/:[A-Za-z]+/g, 'x')
          .replace(/\/\*$/, '');
        expect(findRoom(sample), `${feature.id}: ${path}`).toBeDefined();
      }
  });
  it('hides nothing: no row is hidden and every route-bearing row is live or blocked (founder order 2026-10-17)', () => {
    for (const feature of features) expect(['live', 'blocked'], feature.id).toContain(feature.status);
    for (const feature of features.filter((row) => row.paths.length > 0)) expect(feature.status === 'hidden', feature.id).toBe(false);
  });
  // Catches: a quant room added to public.ts without its path in the quant row, so the beta opens it while algo trading is off (#15059); the route table and the registry are separate lists and no type ties them.
  it('keeps a shared backtest link off with the rest of algo trading (issue 15059)', () => {
    expect(blockedFeatureFor('/quant/share/abc123')?.id).toBe('quant');
    expect(blockedFeatureFor('/quant/backtest')?.id).toBe('quant');
  });
  it('keeps copy trading blocked with its real blocker, and bots live with evidence', () => {
    const rowFor = (path: string) => features.find((feature) => feature.paths.some((pattern) => matchPath(pattern, path)));
    const copy = rowFor('/trade/copy');
    expect(copy?.id).toBe('copy');
    expect(copy?.status).toBe('blocked');
    expect(copy?.reason).toMatch(/fee share/);
    expect(copy?.reason).toMatch(/countries/);
    const bots = rowFor('/trade/bots');
    expect(bots?.id).toBe('bots');
    expect(bots?.status).toBe('live');
    expect(bots?.checked).toMatch(/TRCOPY/);
    expect(rowFor('/otc/tradeInfo')?.status).toBe('blocked');
  });
  it('keeps the old dead ends and the live rooms reachable, never hidden', () => {
    for (const path of [
      '/uc/recharge',
      '/uc/withdraw',
      '/uc/withdraw/address',
      '/portfolio/BTC/repeat-buy',
      '/bank',
      '/bank/earn',
      '/trade/margin',
      '/trade/copy',
      '/otc',
      '/otc/tradeInfo',
      '/pay/request',
      '/p2p',
      '/uc/ad/create',
      '/pay/merchant',
      '/identbusiness',
      '/academy/intro',
      '/campaigns',
      '/uc/promotion',
      '/notice/42',
      '/partner',
      '/home',
      '/money',
      '/money/activity',
      '/trade',
      '/trade/spot/BTC-USDT',
      '/trade/buy',
      '/trade/convert',
      '/trade/options',
      '/execution',
      '/otc',
      '/coin/BTC',
      '/portfolio/BTC',
      '/pay',
      '/pay/send',
      '/pay/receive',
      '/more',
      '/help',
      '/support',
      '/notifications',
      '/uc/account',
      '/uc/safe',
      '/verification',
      '/view',
      '/login',
      '/',
      '/pay/checkout',
    ])
      expect(isHiddenPath(path), path).toBe(false);
  });
  it('keeps the old dead ends marked blocked, so /dev/features still names the reason and the unlock', () => {
    for (const id of ['deposit', 'withdraw', 'repeat-buy', 'margin-futures-options', 'p2p', 'more-rooms'])
      expect(featureById(id)?.status, id).toBe('blocked');
    expect(featureById('business-pay')?.status, 'business-pay opens from the signed-in session').toBe('live');
    expect(featureById('bank-overview')?.paths).toContain('/bank');
    expect(findRoom('/bank')?.alias, '/bank is its own page, not an alias of /money').toBeUndefined();
  });
  it('does not hide simulated markets by their query string either', () => {
    expect(featureById('simulated-markets')?.status).toBe('blocked');
    expect(hiddenFeatureFor('/trade', '?simulated=true')).toBeUndefined();
    expect(hiddenFeatureFor('/trade', '?simulated=false')).toBeUndefined();
    expect(hiddenFeatureFor('/trade', '')).toBeUndefined();
  });
  it('names the landing page of each tab, and none of those homes is hidden', () => {
    expect(tabHome(featureById('deposit')!)).toBe('/money');
    expect(tabHome(featureById('margin-futures-options')!)).toBe('/trade');
    expect(tabHome(featureById('p2p')!)).toBe('/pay');
    expect(tabHome(featureById('more-rooms')!)).toBe('/more');
    expect(tabHome(featureById('promotions-dividends')!)).toBe('/more');
    expect(tabHome(featureById('notices')!)).toBe('/');
    expect(tabHome(featureById('official-channels')!)).toBe('/');
    expect(isFeatureLive('official-channels')).toBe(true);
    expect(tabHome(featureById('public-extras')!)).toBe('/');
    for (const feature of features) expect(isHiddenPath(tabHome(feature)), feature.id).toBe(false);
  });
});

describe('path matching', () => {
  it('captures params and rejects a different shape', () => {
    expect(matchPath('/coin/:asset', '/coin/BTC')).toEqual({ asset: 'BTC' });
    expect(matchPath('/coin/:asset', '/coin')).toBeUndefined();
    expect(matchPath('/coin/:asset', '/coin/BTC/x')).toBeUndefined();
    expect(matchPath('/otc/*', '/otc/trade/1/2')).toEqual({});
    expect(matchPath('/a', '/b')).toBeUndefined();
  });
});

describe('top-bar menus link rooms that open', () => {
  const { t } = shellCopy.forLocale('en');
  it('lists every row in both modes: mode only changes grouping, never what is reachable', () => {
    const hrefs = (mode: 'simple' | 'pro') => tabSpecs(mode).flatMap((tab) => tab.items.map((item) => item.href));
    expect(hrefs('pro')).toEqual(hrefs('simple'));
  });
  it('links the Merchant home from Pay and Academy from More, and uses only plain words', () => {
    expect(
      tabSpecs('simple')
        .find((tab) => tab.door === 'Pay')!
        .items.map((item) => item.href),
    ).toContain('/pay/merchant');
    for (const tab of tabSpecs('simple'))
      for (const item of tab.items) {
        const words = menuItemWords(item, t, 'en');
        const room = findRoom(item.href.split('?')[0] ?? '');
        expect(room, item.href).toBeDefined();
        expect(room?.alias, `${item.href} is an alias, link its target`).toBeUndefined();
        expect(isHiddenPath(item.href.split('?')[0] ?? ''), item.href).toBe(false);
        expect(`${words.title.replace('All rooms', '')} ${words.description}`).not.toMatch(
          /unavailable|not connected|restricted|fixture|lifecycle|room|door|ledger/i,
        );
      }
  });
  it('gives every money room, the Bank rooms included, the one Money door', () => {
    for (const room of rooms.filter((r) =>
      /^\/(bank|money|portfolio)(\/|$)|^\/uc\/(recharge|withdraw|assets|money|record)(\/|$)/.test(r.path),
    ))
      expect(room.door, room.path).toBe('Money');
    expect(findRoom('/bank')?.door).toBe('Money');
    expect(findRoom('/money')?.door).toBe('Money');
  });
  it('sends a signed-out visitor to the public Help centre, never to a page that needs a session', () => {
    const more = tabSpecs('simple', false).find((tab) => tab.door === 'More')!;
    expect(more.href).toBe('/help');
    expect(more.items.map((item) => item.href)).toEqual(['/help']);
    for (const path of ['/help']) expect(findRoom(path)?.area).toBe('public');
    const signedIn = tabSpecs('simple', true).find((tab) => tab.door === 'More')!;
    expect(signedIn.href).toBe('/more');
    expect(signedIn.items.map((item) => item.href)).toEqual(['/academy', '/more', '/support', '/view']);
  });
  it('points the Trade tab at the markets list in Simple and in Pro', () => {
    expect(tabSpecs('simple').find((tab) => tab.door === 'Trade')?.href).toBe('/trade');
    expect(tabSpecs('pro').find((tab) => tab.door === 'Trade')?.href).toBe('/trade');
  });
  it('puts the same five doors on the phone bar, in the same order, More included', () => {
    expect(MOBILE_DOOR_ORDER).toEqual(tabSpecs('simple').map((tab) => tab.door));
    for (const door of MOBILE_DOOR_ORDER)
      expect(
        tabSpecs('simple').some((tab) => tab.door === door),
        door,
      ).toBe(true);
  });
});
