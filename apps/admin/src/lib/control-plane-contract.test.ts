import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeToggle, type ToggleInput } from './control-plane-contract';
const zero = { disabledModules: [], reasons: {}, audit: [] };
const event = {
  at: '2026-10-09T16:00:00.000Z',
  module: 'trade',
  actor: 'historical-actor',
  confirmOperatorId: 'historical-confirmer',
  reason: 'Isolated historical incident',
  previous: false,
  next: true,
  changed: true,
};
const intent: ToggleInput = { module: 'trade', disabled: true, reason: 'Original isolated incident' };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe('retained command helper preserves original uncertainty without replay', () => {
  it.each([
    null,
    {},
    { ...zero, disabledModules: [] },
    { disabledModules: ['trade'], reasons: {}, audit: [{ ...event, changed: 'true' }] },
  ])('unreadable or malformed success is unresolved: %j', (body) => {
    const result = decodeToggle(body, 200, intent, false);
    expect(result).toMatchObject({ ok: false, uncertain: true, intent });
  });
});

describe('unclassified non2xx cannot settle an original command after approval may have started', () => {
  it.each([
    [400, 'edge.invalid_kill_request'],
    [400, 'action_approval.consume_failed'],
    [403, 'scope.insufficient'],
    [409, 'operation.conflict'],
  ])('retains uncertainty for HTTP%s code%s', (status, code) => {
    const original = Object.freeze({ ...intent });
    const result = decodeToggle({ code, error: 'Isolated failure after a possible operation start' }, status as number, original, false);
    expect(result).toMatchObject({ ok: false, uncertain: true, code, intent: original });
    expect(result.intent).toBe(original);
  });
});
