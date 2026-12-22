import { describe, expect, it } from 'vitest';
import {
  MODULE_IDS,
  MODULE_ROUTES,
  configuredModules,
  enabledModuleIds,
  firstEnabledHref,
  isModuleEnabled,
  moduleDisabledResponse,
  moduleForApi,
  isUndecodablePath,
  moduleForPage,
} from './modules';

describe('ADMIN_MODULES gate', () => {
  it('unset or blank leaves every module on', () => {
    for (const env of [{}, { ADMIN_MODULES: '' }, { ADMIN_MODULES: '  ' }]) {
      expect(configuredModules(env)).toBeNull();
      expect(enabledModuleIds(env)).toEqual(MODULE_IDS);
      expect(moduleDisabledResponse('tools', env)).toBeNull();
    }
  });

  it('accounts only enables accounts and hides the rest', () => {
    const env = { ADMIN_MODULES: 'accounts' };
    expect(enabledModuleIds(env)).toEqual(['accounts']);
    expect(isModuleEnabled('accounts', env)).toBe(true);
    for (const id of MODULE_IDS.filter((m) => m !== 'accounts')) expect(isModuleEnabled(id, env)).toBe(false);
    expect(firstEnabledHref(env)).toBe('/accounts');
  });

  it('tolerates spaces and case, and ignores unknown ids (fails closed)', () => {
    expect(enabledModuleIds({ ADMIN_MODULES: ' ACCOUNTS , ledger ,nope' })).toEqual(['accounts', 'ledger']);
    expect(enabledModuleIds({ ADMIN_MODULES: 'accountss' })).toEqual([]);
    expect(firstEnabledHref({ ADMIN_MODULES: 'accountss' })).toBeNull();
  });

  it('maps every nav page to its module, with / as kill-switches', () => {
    expect(MODULE_ROUTES.map((r) => r.id)).toEqual(MODULE_IDS);
    for (const route of MODULE_ROUTES) {
      expect(moduleForPage(route.href)).toBe(route.id);
      if (route.href !== '/') expect(moduleForPage(`${route.href}/`)).toBe(route.id);
    }
    expect(moduleForPage('/login')).toBeNull();
    expect(moduleForPage('/accountsx')).toBeNull();
  });

  it('matches the decoded path, so percent-encoding cannot hide a module', () => {
    expect(moduleForPage('/%74ools')).toBe('tools');
    expect(moduleForPage('/%6Cedger/')).toBe('ledger');
    expect(moduleForPage('/%61ccounts')).toBe('accounts');
    expect(moduleForPage('/%2574ools')).toBe('tools');
    expect(moduleForPage('//tools')).toBe('tools');
    expect(moduleForPage('/accounts/../tools')).toBe('tools');
    expect(moduleForApi('/api/%61ccounts')).toBe('accounts');
    expect(moduleForApi('/api/operator%2Dtools/x')).toBe('tools');
    expect(moduleForPage('/login')).toBeNull();
  });

  it('flags a malformed or endlessly nested encoding so the gate can refuse it', () => {
    for (const path of ['/%', '/tools%', '/%E0%A4%A', '/accounts/%zz']) expect(isUndecodablePath(path), path).toBe(true);
    expect(isUndecodablePath('/%25252525252574ools')).toBe(true);
    for (const path of ['/', '/accounts', '/%74ools', '/%2574ools', '/login']) expect(isUndecodablePath(path), path).toBe(false);
  });

  it('maps API routes; session APIs belong to no module', () => {
    expect(moduleForApi('/api/crm')).toBe('killswitches');
    expect(moduleForApi('/api/accounts')).toBe('accounts');
    expect(moduleForApi('/api/kill-switch')).toBe('killswitches');
    expect(moduleForApi('/api/ledger-freeze')).toBe('ledger');
    expect(moduleForApi('/api/operator-tools')).toBe('tools');
    expect(moduleForApi('/api/bank-ops')).toBe('bank-ops');
    expect(moduleForApi('/api/p2p-ops')).toBe('p2p-ops');
    expect(moduleForApi('/api/pay-ops')).toBe('pay-ops');
    expect(moduleForApi('/api/pay-ops/transfer')).toBe('pay-ops');
    expect(moduleForPage('/pay-ops')).toBe('pay-ops');
    expect(moduleForApi('/api/pay-halts')).toBe('ledger');
    expect(moduleForApi('/api/session')).toBeNull();
    expect(moduleForApi('/api/session/passkey')).toBeNull();
  });

  it('puts the trade desk pages and APIs behind the tradeops module', () => {
    expect(moduleForPage('/trade-ops')).toBe('tradeops');
    expect(moduleForPage('/trade-ops/orders')).toBe('tradeops');
    expect(moduleForPage('/%74rade-ops/kill-switch')).toBe('tradeops');
    expect(moduleForApi('/api/trade-ops/approvals')).toBe('tradeops');
    expect(moduleForApi('/api/trade-ops/kill-switch')).toBe('tradeops');
    expect(MODULE_ROUTES.find((r) => r.id === 'tradeops')).toEqual({ id: 'tradeops', href: '/trade-ops', label: 'Trade desk' });
    expect(isModuleEnabled('tradeops', { ADMIN_MODULES: 'accounts' })).toBe(false);
    expect(isModuleEnabled('tradeops', { ADMIN_MODULES: 'accounts,tradeops' })).toBe(true);
  });

  it('route guard answers 404 only for disabled modules', async () => {
    const env = { ADMIN_MODULES: 'accounts' };
    expect(moduleDisabledResponse('accounts', env)).toBeNull();
    const res = moduleDisabledResponse('tools', env);
    expect(res?.status).toBe(404);
    expect(await res?.json()).toEqual({ error: 'not_found' });
  });
});
