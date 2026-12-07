import { describe, expect, it } from 'vitest';
import { sectionFor, sections } from './sections';

describe('account sections', () => {
  it('maps each route to its section', () => {
    expect(sectionFor('/uc/account')).toBe('account');
    expect(sectionFor('/uc/safe')).toBe('security');
    expect(sectionFor('/uc/trading-permissions')).toBe('permissions');
    expect(sectionFor('/verification')).toBe('verification');
    expect(sectionFor('/view')).toBe('display');
    expect(sectionFor('/verification?x=1')).toBe('verification');
  });
  it('links only to the five routes, once each', () => {
    expect(sections.map((section) => section.href)).toEqual([
      '/uc/account',
      '/uc/safe',
      '/uc/trading-permissions',
      '/verification',
      '/view',
    ]);
    expect(sections.map((section) => sectionFor(section.href))).toEqual(sections.map((section) => section.id));
  });

  it('ignores ?look= query parameters and resolves sub-routes and fallback routes cleanly', () => {
    expect(sectionFor('/uc/safe?look=a')).toBe('security');
    expect(sectionFor('/view?look=b')).toBe('display');
    expect(sectionFor('/uc/trading-permissions?look=c')).toBe('permissions');
    expect(sectionFor('/uc/safe/api-keys')).toBe('security');
    expect(sectionFor('/uc')).toBe('account');
  });
});
