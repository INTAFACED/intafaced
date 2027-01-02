// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { add } from '../../../base/dec';
import type { Group } from '../../../plug/rooms/group';
import { costsOf, exactly, earns, joined, signs, without } from './parts';
import { percentOf } from '../family';

const group = (leader: string, ours: string, alone: string, most = alone): Group => ({
  code: 'F3VgSKeCTZf1anc5',
  name: 'Night desk',
  ledBy: '@nightdesk',
  leader: '0x2222222222222222222222222222222222222222',
  version: 1,
  cost: { exchange: '0.00045', leader, ours, alone, most },
});

describe('what an invitation says about money', () => {
  // Catches: a part that is rounded away, or three parts that no longer make the sum above them.
  it.each(['100', '1000', '10000', '123.45'])('shows every digit of a trade for $%s', (dollars) => {
    const c = costsOf(group('0.0000299997', '0.0000200003', '0.00005').cost, dollars);
    expect(add(c.exchange, c.leader, c.ours)).toBe(c.all);
    for (const part of [c.exchange, c.leader, c.ours]) expect(exactly(part).replace(/[$,]/g, '')).toContain(part);
  });
  it('writes cents as cents and smaller amounts in full', () => {
    expect([exactly('0.5'), exactly('0.003'), exactly('1234.5')]).toEqual(['$0.50', '$0.003', '$1,234.50']);
    expect(percentOf('0.00005')).toBe('0.005%');
  });
  // Catches: "the fee you pay anyway" and "you pay the same" where nobody pays one without the group.
  it('says only what is so at the fee of now', () => {
    expect(earns(group('0.00003', '0.00002', '0.00005'))).toBe('@nightdesk earns $0.03 each time you buy or sell for $1,000.');
    expect(without(group('0.00003', '0.00002', '0.00005'), '1000')).toBe('Without the group you pay the same $0.50.');
    expect(without(group('0.00003', '0.00002', '0.0001'), '1000')).toBe('Without the group you pay $0.55.');
    const none = group('0', '0', '0');
    expect(earns(none)).toContain('earns nothing');
    expect(without(none, '1000')).toBe('Without the group you pay the same $0.45.');
  });
  // Catches: a promise below what the wallet signs.
  it('names the number that is signed', () => {
    expect(signs(group('0.00003', '0.00002', '0.00005'))).toContain('never more than 0.005% on top');
    expect(signs(group('0.0000625', '0.0001875', '0.00025', '0.001'))).toBe(
      'You agree to the app fee once: 0.025% on a trade like this, and never more than 0.1% on any order.',
    );
  });
  // Catches: somebody joins, sees no money anywhere, and doesn't know whether they can trade at all.
  it('tells whoever joined what they can use, and nothing where nobody knows', () => {
    expect(joined({ free: '10000', simulated: true })).toBe(
      'You’re in. You can use $10,000.00 of simulated funds. Your first ticket opens without leverage.',
    );
    expect(joined({ free: null, simulated: true })).toBe('You’re in. Your first ticket opens without leverage.');
  });
});
