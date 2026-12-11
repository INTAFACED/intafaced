import { describe, expect, it } from 'vitest';
import { payEnv } from './env.testkit.js';


describe('PAY_DEFAULT_FEE_BPS unset refuse', () => {

  it('the boot settings read a blank or missing default fee as unset — never 0', () => {
    expect(payEnv({ PAY_DEFAULT_FEE_BPS: undefined }).PAY_DEFAULT_FEE_BPS).toBeNull();
    expect(payEnv({ PAY_DEFAULT_FEE_BPS: '' }).PAY_DEFAULT_FEE_BPS).toBeNull();
    expect(payEnv({ PAY_DEFAULT_FEE_BPS: '   ' }).PAY_DEFAULT_FEE_BPS).toBeNull();
    expect(payEnv({ PAY_DEFAULT_FEE_BPS: '250' }).PAY_DEFAULT_FEE_BPS).toBe(250);
    expect(payEnv({ PAY_DEFAULT_FEE_BPS: '0' }).PAY_DEFAULT_FEE_BPS).toBe(0);
  });


});
