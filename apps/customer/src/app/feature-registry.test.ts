import { describe, expect, it } from 'vitest';
import { blockedFeatureFor, featureById, features, hiddenFeatureFor, isFeatureLive, isHiddenPath, tabHome } from './feature-registry';
import { findRoom, rooms, searchRooms } from './navigation';
import { matchPath } from './path-match';
import { APP_LINKS, appMenuLinks, appTab } from './app-links';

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
  // Catches: a quant room added to public.ts without its path in the quant row, so the beta opens it while algo trading is off; the route table and the registry are separate lists and no type ties them.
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
  it('open the four places, Home, the markets list, Money and the Account hub, in that order, and Help from the desk', () => {
    expect(APP_LINKS).toEqual({ home: '/home', trade: '/trade', money: '/money', account: '/uc/account' });
    expect(appMenuLinks()).toEqual(['/home', '/trade', '/money', '/uc/account', '/help']);
  });
  it('link only rooms that open, never an alias or a hidden room', () => {
    for (const href of appMenuLinks()) {
      const room = findRoom(href);
      expect(room, href).toBeDefined();
      expect(room?.alias, `${href} is an alias, link its target`).toBeUndefined();
      expect(isHiddenPath(href), href).toBe(false);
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
  it('points the Trade tab at the desk in Simple and in Pro, never the empty spot desk, and finds the Trade menu rooms by search', () => {
    const found = (words: string) => searchRooms(words, 'Personal').map((room) => room.path);
    expect(found('markets')).toContain('/trade');
    expect(found('positions')).toContain('/trade/positions');
    expect(found('order history')).toContain('/trade/orders');
    expect(found('journal')).toContain('/trade/journal');
    expect(found('risk rules')).toContain('/trade/risk/rules');
    expect(APP_LINKS.trade).not.toMatch(/^\/trade\/spot\//);
  });
  it("puts each room under the tab it lives in: Pay's under Money, More's and the person rooms under Account", () => {
    expect(appTab('Home', '/home')).toBe('home');
    expect(appTab('Trade', '/trade/buy')).toBe('trade');
    expect(appTab('Pay', '/pay/send')).toBe('money');
    expect(appTab('More', '/more')).toBe('account');
    expect(appTab(undefined, '/uc/safe')).toBe('account');
    expect(appTab(undefined, '/help')).toBe('account');
    expect(appTab(undefined, '/helpdetail')).toBe('account');
    expect(appTab(undefined, '/developers')).toBe('account');
    expect(appTab(undefined, '/status')).toBe('account');
    expect(appTab(undefined, '/fees')).toBe('account');
    expect(appTab(undefined, '/notifications')).toBeUndefined();
    expect(appTab('Trade', '/coin/BTC')).toBe('home');
    expect(appTab('Trade', '/coin/BTC', true), 'a coin is a market on the desktop').toBe('trade');
    expect(appTab(findRoom('/notifications')?.door, '/notifications'), 'drawn with no tab lit (#15402)').toBeUndefined();
  });
});
