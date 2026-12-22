// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authoredRefusal } from '../../../../shared/api';
import { READ_STALE } from '../../venue/poll';
import { ReadProblem, type ReadFailure } from './read-problem';
import { VenueOutageProvider } from '../../venue/venue-outage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setOnline = (onLine: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, value: onLine });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setOnline(true);
});

const LOST: ReadFailure = authoredRefusal('unreachable', { key: 'serviceUnreachable' });
const DOWN: ReadFailure = { reason: 'unreachable', code: 'trade.venue.venue_down', status: 503, message: 'TEST detail' };
const STALE: ReadFailure = { reason: 'unreachable', code: READ_STALE, message: '' };
const BROKEN: ReadFailure = { reason: 'unreachable', status: 500, message: 'TEST one read is broken' };

const show = (...failures: ReadFailure[]) =>
  act(async () =>
    root.render(
      <VenueOutageProvider retry={() => undefined} log={() => undefined}>
        {failures.map((failure, i) => (
          <ReadProblem key={i} failure={failure} venueName="TEST Venue" />
        ))}
      </VenueOutageProvider>,
    ),
  );
const said = () =>
  [...host.querySelectorAll('[data-testid="venue-read-problem"]')].map((el) => el.querySelector('p')?.textContent ?? el.textContent);
const missing = () => host.querySelectorAll('[data-testid="venue-read-missing"]').length;

describe('what a desk says when its reads fail together', () => {
  // Catches: a lost network read as nine red alarms, one in each widget, each saying the venue could not be read; every one of them is true and none says what to do.
  it('a service out of reach is said once, and the other panels say only that they are not read', async () => {
    await show(LOST, LOST, LOST);
    expect(said()).toEqual(['INTAFACED isn’t answering. Reconnecting by itself.']);
    expect(missing()).toBe(2);
  });

  // Catches: the venue blamed for the trader's own lost connection, which sends them to look for trouble in the wrong place.
  it('while the device is offline every kind of silence is the connection, never the venue', async () => {
    setOnline(false);
    await show(DOWN, LOST, STALE);
    expect(said()).toEqual(['You’re offline. Old figures are hidden, and everything catches up by itself when you’re back.']);
    expect(host.textContent).not.toContain('TEST Venue');
    expect(missing()).toBe(2);
  });

  it('figures gone too old together are said once', async () => {
    await show(STALE, STALE);
    expect(said()).toEqual(['The venue hasn’t answered for a while, so its figures are hidden until it does.']);
    expect(missing()).toBe(1);
  });

  // Catches: one fault of ours read as five red alarms, the same sentence in every panel, while a second, different fault is lost among them.
  it('the same fault in many panels is one red line, and a different one still gets its own', async () => {
    const other: ReadFailure = { ...BROKEN, message: 'TEST another fault' };
    await show(BROKEN, BROKEN, other, BROKEN);
    expect(said()).toEqual(['Couldn’t read the venue: TEST one read is broken', 'Couldn’t read the venue: TEST another fault']);
    expect(missing()).toBe(2);
  });

  // Catches: a rate limit shown as a red failure with a button that only asks again and earns a longer wait.
  it('a venue asking for a pause is a quiet wait, not a failure', async () => {
    await show({ reason: 'error', code: 'edge.rate_limited', status: 429, message: 'TEST too many' });
    expect(said()).toEqual([]);
    expect(host.querySelector('[data-testid="venue-read-held"]')?.textContent).toBe('Reading the venue again in a moment…');
    expect(host.querySelector('button')).toBeNull();
  });

  it('one broken read is that panel’s own, and does not speak for the others', async () => {
    await show(BROKEN, LOST);
    expect(said()).toEqual(['Couldn’t read the venue: TEST one read is broken', 'INTAFACED isn’t answering. Reconnecting by itself.']);
  });
});
