import { describe, expect, it } from 'vitest';
import { reach } from '../data/static-reach.test-util';

/** Every app file the first download carries: the static imports reachable from main.tsx (dynamic `import()` excluded). */
const firstPaintFiles = () => new Set(reach('main.tsx'));

describe('the first download', () => {
  const files = firstPaintFiles();

  it('is found from main.tsx', () => {
    expect(files.has('app/App.tsx')).toBe(true);
  });

  // Rooms outside the signed-in doors, and the merchant portal, load on demand (Home's speed budget).
  it.each([
    'features/public/PublicRoutes',
    'features/public/AuthForm',
    'features/protocol/ProtocolRoutes',
    'app/Web3Shell',
    'app/DevFeatures',
    'features/account/AccountRoutes',
    'features/pay/portal/access/',
    'features/pay/portal/chrome/Chrome',
    'features/pay/portal/home-layout/Navigation',
  ])('leaves out %s', (prefix) => {
    expect([...files].filter((file) => file.startsWith(prefix))).toEqual([]);
  });
});
