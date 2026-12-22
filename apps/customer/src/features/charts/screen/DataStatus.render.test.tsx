import { renderToString } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { DataStatus } from './data-status';
import { StatusChip } from './DataStatus';

const status = (chip: DataStatus['chip']): DataStatus => ({
  chip,
  feed: 'connected',
  ageSeconds: 2,
  feedAgeSeconds: 2,
  lastTradeMs: 0,
  state: null,
  stateSinceMs: null,
  thresholdSeconds: null,
  delayedBy: null,
  staleBy: null,
  staleAgeSeconds: null,
  feedStoppedAtMs: null,
  stoppedAgeSeconds: null,
  orderEntry: 'open',
  test: false,
});

// Catches: a chart head telling a trader that our own setting is missing; the word is a valid status to types.
it('says a feed that answers is connected where its data class is not set, and still says what is live', () => {
  const unset = renderToString(<StatusChip status={status('class_unset')} />);
  expect(unset).toContain('aria-label="Data status: Connected"');
  expect(unset).not.toMatch(/class not set/i);
  expect(renderToString(<StatusChip status={status('live')} />)).toContain('data-status="live"');
});
