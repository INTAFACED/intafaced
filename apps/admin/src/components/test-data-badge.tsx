import 'server-only';
import { readOperatorEnv } from '@/lib/operator-env';

export function isTestData(): boolean {
  try {
    return readOperatorEnv().appEnv !== 'prod';
  } catch {
    return true;
  }
}

export function TestDataBadge() {
  if (!isTestData()) return null;
  return (
    <p className="mp-testdata" role="note" data-testid="test-data-badge">
      <span className="mp-testdata__dot" aria-hidden="true" />
      <strong>Test data</strong>
      <span className="mp-testdata__hint">Not real money. Figures here come from a non-production environment.</span>
    </p>
  );
}
