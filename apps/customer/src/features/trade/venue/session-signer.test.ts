import { describe, expect, it } from 'vitest';
import type { HeldKey, SessionView } from '../../protocol';
import { sessionLine } from './session-signer';
import { venueCopy } from './venue-copy';

// The beta's "place an order" step on a venue whose orders the owner's wallet cannot sign (Hyperliquid's L1 actions name
// chain 1337): who signs each desk action, what the desk says about the session, and every branch of starting one.

const AGENT = '0x2222222222222222222222222222222222222222';
const live: HeldKey = { address: AGENT, privateKey: `0x${'ab'.repeat(32)}`, nextTicket: 1, pendingOrder: null };

const view = (agentAddress: string, state: SessionView['state'], extra: Partial<SessionView> = {}): SessionView => ({
  sessionId: 'fam.1',
  actionKey: 'session-key:u:v:fam.1',
  agentAddress,
  validUntil: '2026-11-25T10:00:00.000Z',
  state,
  replacedBy: null,
  refusal: null,
  ...extra,
});

describe('what the desk says about the session', () => {
  it('an approval sent with no answer from the venue: Start sends the same one again', () => {
    expect(sessionLine(view(AGENT, 'approving'), null)).toEqual({ line: 'pending', offer: 'start' });
    expect(sessionLine(view(AGENT, 'approving'), live)).toEqual({ line: 'pending', offer: 'start' });
  });
  it('an approval the wallet has not signed, with the key held or after a reload: nothing was sent (#12996)', () => {
    expect(sessionLine(view(AGENT, 'awaiting_signature'), live)).toEqual({ line: 'unsigned', offer: 'start' });
    expect(sessionLine(view(AGENT, 'awaiting_signature'), null)).toEqual({ line: 'unsigned', offer: 'start' });
  });
  it('the words name the true reason: a reload for a live key not held, nothing sent for an unsigned approval (#12996)', () => {
    const { t } = venueCopy.forLocale('en');
    expect(t('Session line elsewhere')).toContain('the page was reloaded');
    expect(t('Session line unsigned')).toContain('nothing was sent');
    expect(t('Session line unsigned')).not.toContain('no answer from the venue');
    expect(t('Session line unsigned')).not.toContain('same approval');
  });
});

// ── starting a session ────────────────────────────────────────────────────────────────────────────────────────────
