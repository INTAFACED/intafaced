// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { settled } from '../../desk/parts/scans.ts';
import { fits, linkOf, listed, scanGiven, scanTaken, sessionOf } from './copies.ts';

const given = scanGiven({ name: 'Breakouts', set: settled({ span: 4, when: [{ of: 'strength', way: 'least', than: 2 }] }) });
describe('a scan that is copied', () => {
  // Catches: one of their own changed or dropped by it, also one this version can't read.
  it('is added and changes none of theirs', () => {
    const mine = [{ id: 'a', name: 'breakouts', set: { span: 1 }, from: 'a newer version' }, { odd: true }],
      before = JSON.stringify(mine),
      got = scanTaken(mine, given);
    if ('no' in got) throw new Error(got.no);
    const next = got.next as { id: string; name: string }[];
    expect(JSON.stringify(mine)).toBe(before);
    expect(JSON.stringify(next.slice(0, 2))).toBe(before);
    expect(next[2]).toMatchObject({ id: got.id, name: 'Breakouts 2' });
    expect(scanTaken(next, given)).toEqual({ id: got.id, next: null });
    expect(scanTaken({ not: 'a list' }, given)).toHaveProperty('no');
  });
  it('is one our service takes', () => expect(fits({ scans: [given] })).toBe(true));
});

describe('a session', () => {
  afterEach(() => vi.unstubAllGlobals());
  /** A device eight hours ahead: a time without a zone is its own. Setting TZ does nothing in a worker thread. */
  class Ahead extends Date {
    constructor(at: string | number = Date.now()) {
      super(typeof at === 'string' && !/Z$|[+-]\d\d:\d\d$/.test(at) ? `${at}+08:00` : at);
    }
  }
  // Catches: a time that is read as UTC, so that everybody comes at the wrong hour.
  it('is written in the leader’s own time and kept as one moment', () => {
    vi.stubGlobal('Date', Ahead);
    expect(sessionOf({ title: ' Weekly  review ', at: '2027-01-05T20:30', link: 'example.com/live' })).toMatchObject({
      title: 'Weekly review',
      at: '2027-01-05T12:30:00.000Z',
      link: 'https://example.com/live',
    });
  });
  it('opens nothing but a plain address', () => {
    for (const bad of ['javascript:alert(1)', 'http://example.com', 'https://somebody@example.com', 'https://localhost', ' '])
      expect(linkOf(bad), bad).toBeNull();
    expect(sessionOf({ title: 'x', at: '', link: 'javascript:alert(1)' })).toHaveProperty('no');
  });
  it('stands first when it is next, and last when it is over', () => {
    const at = (id: string, when: string | null) => ({ id, title: id, at: when, link: 'https://example.com/' }),
      all = [
        at('over', '2027-01-01T10:00:00.000Z'),
        at('later', '2027-01-09T10:00:00.000Z'),
        at('lesson', null),
        at('now', '2027-01-02T11:00:00.000Z'),
      ],
      { next, lessons, past } = listed(all, Date.parse('2027-01-02T12:00:00Z'));
    expect([next, lessons, past].map((x) => x.map((one) => one.id))).toEqual([['now', 'later'], ['lesson'], ['over']]);
  });
});
