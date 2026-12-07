import { describe, expect, it } from 'vitest';
import { reach } from './static-reach.test-util';

// The session and the shared data layer load with every page, so the big per-area copy catalogs stay out of them.
describe.each(['features/session/session.tsx', 'data/index.ts', 'features/home/screen/index.tsx'])('%s', (entry) => {
  const files = reach(entry);
  it.each(['features/trade/copy.tsx', 'features/trade/trade-api.ts', 'features/money/copy.ts', 'features/money/contracts.ts'])(
    'leaves out %s',
    (file) => expect(files).not.toContain(file),
  );
});
