import { describe, expect, it } from 'vitest';
import { quoteConventionSchema } from './instruments.js';
import { generateOpenApiFromZod, refuseIeeeSdkMoney, refuseSilentContractBreak, ZOD_TO_OPENAPI } from './openapi-from-zod.js';

describe('CARD G-developer OpenAPI from Zod 4', () => {
  it('generates OpenAPI from existing Zod 4 schemas made before the adapter loads', () => {
    const result = generateOpenApiFromZod({
      schemas: { QuoteConvention: quoteConventionSchema },
      title: '@intafaced/contracts',
      version: '0.0.0',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.adapter).toBe(ZOD_TO_OPENAPI);
      expect(result.adapterVersion).toBe('8.5.0');
      expect(result.document.openapi.startsWith('3.')).toBe(true);
      const schema = result.document.components?.schemas?.QuoteConvention as { properties?: Record<string, { type?: string }> } | undefined;
      expect(schema?.properties?.unitSize?.type).not.toBe('number');
      expect(schema?.properties?.pipSize?.type).not.toBe('number');
    }
  });
});

describe('CARD G-developer contractual deprecation', () => {
  it('refuses a removed field without deprecation', () => {
    const result = refuseSilentContractBreak({
      previousFields: ['tickSize', 'lotSize'],
      nextFields: ['tickSize'],
    });
    expect(result?.reason).toBe('deprecation_unset');
  });
});

describe('CARD G-developer SDK decimal handling', () => {
  it('refuses IEEE / JS number money', () => {
    expect(refuseIeeeSdkMoney({ ieee: true })?.reason).toBe('ieee_money');
    expect(refuseIeeeSdkMoney({ wireType: 'number' })?.reason).toBe('ieee_money');
    expect(refuseIeeeSdkMoney({ jsType: 'number' })?.reason).toBe('ieee_money');
    expect(refuseIeeeSdkMoney({ format: 'double' })?.reason).toBe('ieee_money');
  });

  it('refuses unset decimal handling', () => {
    expect(refuseIeeeSdkMoney({ wireType: 'integer' })?.reason).toBe('decimal_unset');
  });

  it('accepts an explicit decimal string', () => {
    expect(refuseIeeeSdkMoney({ wireType: 'string', format: 'decimal' })).toBeNull();
  });
});
