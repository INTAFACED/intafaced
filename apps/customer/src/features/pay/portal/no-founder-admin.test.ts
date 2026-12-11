import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const banned = new RegExp(['founder', 'Admin'].join(''), 'i');
const root = fileURLToPath(new URL('../../..', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : sources(full);
    return /\.(ts|tsx|css|mjs|html)$/.test(name) && !/\.(test|pw)\.|\.fixtures\./.test(name) ? [full] : [];
  });
}

async function recordCalls(text: string): Promise<{ module: string; path: string }[]> {
  const out: { module: string; path: string }[] = [];
  for (const m of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'@intafaced\/contracts\/([\w-]+)'/g)) {
    const names = m[1]!
      .split(',')
      .map((x) => x.trim().replace(/^type\s+/, ''))
      .filter((x) => /^[A-Z][A-Z0-9_]+$/.test(x));
    if (!names.length) continue;
    const mod = (await import(`@intafaced/contracts/${m[2]}`)) as Record<string, unknown>;
    for (const name of names) {
      const r = mod[name] as { module?: unknown; path?: unknown } | undefined;
      if (typeof r?.module === 'string' && typeof r.path === 'string') out.push({ module: r.module, path: r.path });
    }
  }
  return out;
}

describe('no founder or operator door in the merchant portal (G9)', () => {
  it('names no founder-only procedure anywhere in the pay feature', () => {
    const offenders = sources(join(root, 'features', 'pay')).filter((file) => banned.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('calls only merchant-scoped namespaces from the portal', async () => {
    const portal = sources(join(root, 'features', 'pay', 'portal')).filter((file) => /[\\/](api|api-core)\.ts$/.test(file));
    expect(portal.length).toBe(6);
    const text = portal.map((file) => readFileSync(file, 'utf8')).join('\n');
    const namespaces =
      '((?:(?:merchant|merchantOps|merchantCatalog|merchantStores|merchantMetrics|merchantControl|merchantAnalytics|submerchant|submerchantPermission|payHalts|payment|settlement|conversion)\\.[A-Za-z.]+|railHealth))';
    const procedures = [
      ...[...text.matchAll(new RegExp(`'${namespaces}'`, 'g'))].map((m) => m[1]!),
      ...(await recordCalls(text)).filter((r) => r.module === 'pay' && new RegExp(`^${namespaces}$`).test(r.path)).map((r) => r.path),
    ];
    expect(procedures.length).toBeGreaterThan(20);
    for (const name of procedures)
      expect(name, name).toMatch(
        new RegExp(
          [
            '^(merchantOps\\.|merchantCatalog\\.|merchantStores\\.|merchantMetrics\\.|merchantAnalytics\\.|submerchant(Permission)?\\.|merchant\\.(me|myAccess|create|submitKyb|setPayoutDestination|listLinks|checkoutSettings\\.get|payoutDestinations\\.(add|cancelHold|list|setDefault|remove)|statement\\.list|businessProfile\\.[A-Za-z]+|onboarding\\.progress|onboardingDraft|saveOnboardingDraft|terms\\.accept)$|railHealth$',
            'payment\\.(list|get|history|refunds\\.(list|get))$',
            'payment\\.(views\\.(list|create|delete)|unmask)$',
            'settlement\\.(list|get|lines|clearing|lifecycle|payout)$',
            'payHalts\\.status$',
            'merchantControl\\.(get|reserve|topUp\\.options|usage|pricing\\.(preview|history)|tiers\\.list|limits\\.(open|requestIncrease|withdraw)|approvals\\.(list|request|decide|cancel))$',
            'conversion\\.(quote|execute|get|list)$)',
          ].join('|'),
        ),
      );
    expect(text).not.toMatch(/admin:|operator|killswitch/i);
  });
  it('reaches only allowlisted procedures from every api and client file under the portal', async () => {
    const portalRoot = join(root, 'features', 'pay', 'portal');
    const files = sources(portalRoot).filter((file) => /[\\/](?:[^\\/]*api[^\\/]*|[^\\/]*client)\.ts$/.test(file));
    const rel = files.map((file) => file.slice(portalRoot.length + 1).replace(/\\/g, '/'));
    for (const must of [
      'api.ts',
      'api-core.ts',
      'api-tools.ts',
      'money/api.ts',
      'payments/api.ts',
      'settings/api.ts',
      'catalog/api.ts',
      'settings/account/account-api.ts',
      'settings/analytics/client.ts',
      'settings/reports/client.ts',
      'settings/developers/client.ts',
    ])
      expect(rel, must).toContain(must);
    const wholeNamespaces = new Set([
      'merchantOps',
      'merchantCatalog',
      'merchantStores',
      'merchantCheckout',
      'merchantCheckoutMethods',
      'merchantReceivingWallet',
      'merchantMetrics',
      'merchantAnalytics',
      'submerchant',
      'submerchantPermission',
      'subscription',
      'mandate',
      'apiKeys',
    ]);
    const mixedNamespaces: Record<string, Set<string>> = {
      merchant: new Set([
        'merchant.me',
        'merchant.myAccess',
        'merchant.create',
        'merchant.submitKyb',
        'merchant.setPayoutDestination',
        'merchant.listLinks',
        'merchant.checkoutSettings.get',
        'merchant.payoutDestinations.add',
        'merchant.payoutDestinations.cancelHold',
        'merchant.payoutDestinations.list',
        'merchant.payoutDestinations.setDefault',
        'merchant.payoutDestinations.remove',
        'merchant.statement.list',
        'merchant.onboarding.progress',
        'merchant.onboardingDraft',
        'merchant.saveOnboardingDraft',
        'merchant.businessProfile.get',
        'merchant.businessProfile.history',
        'merchant.businessProfile.submit',
        'merchant.businessProfile.confirm',
        'merchant.businessProfile.setSecondApproval',
        'merchant.terms.accept',
        'merchant.category.get',
        'merchant.category.choose',
      ]),
      merchantControl: new Set([
        'merchantControl.get',
        'merchantControl.reserve',
        'merchantControl.topUp.options',
        'merchantControl.usage',
        'merchantControl.pricing.preview',
        'merchantControl.pricing.history',
        'merchantControl.tiers.list',
        'merchantControl.limits.open',
        'merchantControl.limits.requestIncrease',
        'merchantControl.limits.withdraw',
        'merchantControl.approvals.list',
        'merchantControl.approvals.request',
        'merchantControl.approvals.decide',
        'merchantControl.approvals.cancel',
      ]),
      payment: new Set([
        'payment.list',
        'payment.get',
        'payment.history',
        'payment.refunds.list',
        'payment.refunds.get',
        'payment.views.list',
        'payment.views.create',
        'payment.views.delete',
        'payment.unmask',
      ]),
      settlement: new Set([
        'settlement.list',
        'settlement.get',
        'settlement.lines',
        'settlement.clearing',
        'settlement.lifecycle',
        'settlement.payout',
      ]),
      payHalts: new Set(['payHalts.status']),
      conversion: new Set(['conversion.quote', 'conversion.execute', 'conversion.get', 'conversion.list']),
      kyb: new Set([
        'kyb.entityTypes.read',
        'kyb.application.current',
        'kyb.application.start',
        'kyb.application.changeType',
        'kyb.application.saveSection',
        'kyb.application.restart',
        'kyb.application.submit',
        'kyb.documents.checklist',
        'kyb.documents.upload',
        'kyb.requests.list',
        'kyb.requests.answer',
      ]),
    };
    const bare = new Set([
      'railHealth',
      'setApiKeyRequestSigning',
      'rotateSigningSecret',
      'bindApiKeyIpAllowlist',
      'unbindApiKeyIpAllowlist',
    ]);
    const notProcedures = new Set(['portal.local']);
    const offenders: string[] = [];
    let seen = 0;
    for (const [i, file] of files.entries()) {
      const text = readFileSync(file, 'utf8');
      const named = new Set<string>();
      for (const m of text.matchAll(/['"`]([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+)['"`]/g)) named.add(m[1]!);
      for (const m of text.matchAll(/(?<![.\w])(?:query|mutate|identityMutate)\(\s*['"`]([A-Za-z][A-Za-z0-9.]*)['"`]/g)) named.add(m[1]!);
      for (const r of await recordCalls(text)) named.add(r.path);
      for (const name of named) {
        if (notProcedures.has(name)) continue;
        seen += 1;
        const space = name.split('.')[0]!;
        const ok = !name.includes('.') ? bare.has(name) : wholeNamespaces.has(space) || (mixedNamespaces[space]?.has(name) ?? false);
        if (!ok) offenders.push(`${rel[i]}: ${name}`);
      }
    }
    expect(seen).toBeGreaterThan(80);
    expect(offenders).toEqual([]);
  });
  it('keeps the whole customer app free of the founder namespace', () => {
    const offenders = sources(root).filter((file) => banned.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
