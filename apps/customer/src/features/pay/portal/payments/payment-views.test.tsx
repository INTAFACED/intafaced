import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
// Server rendering has no external store snapshot for the language preference; read it directly.
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
// `null` is "no business frame"; otherwise whether the person holds `payments.unmask`.
let unmask: boolean | null = null;
vi.mock('../access/MerchantAccess', async (original) => {
  const real = await original<typeof import('../access/MerchantAccess')>();
  return {
    ...real,
    useOptionalMerchantAccess: () => (unmask === null ? null : { can: (need: string) => (need === 'payments.unmask' ? unmask : true) }),
  };
});
import type { PortalApi } from '../api';
import type * as p from '../schemas';
import { PayerEmailCell } from './PaymentViews';

// TEST DATA written for these tests. None of it is a real payer, payment or amount.
const portal = {} as PortalApi;
const payment = (customerEmail: string | null) => ({ id: 'aa000001-0000-4000-8000-000000000001', customerEmail }) as p.Payment;

describe('saved payment views and the payer email (M-adv-payments-core-01)', () => {
  it('shows the masked email with Unmask only to a role holding payments.unmask', () => {
    unmask = true;
    const finance = renderToString(<PayerEmailCell portal={portal} payment={payment('a***@e***.test')} />);
    expect(finance).toContain('a***@e***.test');
    expect(finance).toContain('>Unmask<');
    unmask = false;
    const viewer = renderToString(<PayerEmailCell portal={portal} payment={payment('a***@e***.test')} />);
    expect(viewer).toContain('a***@e***.test');
    expect(viewer).not.toContain('Unmask');
    unmask = null;
    expect(renderToString(<PayerEmailCell portal={portal} payment={payment('a***@e***.test')} />)).not.toContain('Unmask');
  });
});
