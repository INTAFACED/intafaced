// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadProblem } from './VenueKit';
import { VenueOutageProvider } from './venue-outage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DOWN = { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'Venue simulator is down (TEST switch)' };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('a venue outage on one desk', () => {
  // Catches: the futures desk showing "Venue simulator is down: Venue simulator is down (TEST switch)" four times, the adapter's raw text, with no next step.
  it('reads as one plain line with a Try again key, however many panels failed, and keeps the raw detail out of sight (#16141)', async () => {
    const retry = vi.fn();
    const logged: string[] = [];
    await act(async () =>
      root.render(
        <VenueOutageProvider retry={retry} log={(line) => logged.push(line)}>
          <ReadProblem failure={DOWN} venueName="TEST Venue" />
          <ReadProblem failure={DOWN} venueName="TEST Venue" />
          <ReadProblem failure={DOWN} venueName="TEST Venue" />
          <ReadProblem failure={DOWN} venueName="TEST Venue" />
        </VenueOutageProvider>,
      ),
    );
    const lines = host.querySelectorAll('[data-testid="venue-read-problem"]');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.querySelector('p')?.textContent).toBe('TEST Venue isn’t answering. Nothing was changed there. Trying again.');
    expect(host.textContent).not.toContain('TEST switch');
    expect(host.querySelectorAll('[data-testid="venue-read-missing"]'), 'the other panels say only that they are not read').toHaveLength(3);
    expect(logged).toEqual(['venue TEST Venue down: Venue simulator is down (TEST switch)']);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="venue-read-retry"]')!.click());
    expect(retry).toHaveBeenCalledTimes(1);
  });

  // Catches: the outage line vanishing from the desk while other panels still fail, once the panel that drew it recovers or unmounts; only one panel draws it, so no other test sees the hand-over.
  it('moves the line to the next failed panel when the one showing it recovers', async () => {
    const view = (first: typeof DOWN | null) => (
      <VenueOutageProvider retry={() => undefined} log={() => undefined}>
        <div data-testid="first">
          <ReadProblem failure={first} venueName="TEST Venue" />
        </div>
        <div data-testid="second">
          <ReadProblem failure={DOWN} venueName="TEST Venue" />
        </div>
      </VenueOutageProvider>
    );
    await act(async () => root.render(view(DOWN)));
    expect(host.querySelector('[data-testid="first"] [data-testid="venue-read-problem"]')).not.toBeNull();
    await act(async () => root.render(view(null)));
    expect(host.querySelectorAll('[data-testid="venue-read-problem"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="second"] [data-testid="venue-read-problem"]')).not.toBeNull();
  });

  // Catches: the one outage line landing in a panel the person cannot see (a hidden panel, or one whose read flickered back into the queue), as on the futures desk's journey run; no other test lays panels out.
  it('is drawn by the first panel on screen, in page order, whichever failed first', async () => {
    const view = (first: typeof DOWN | null) => (
      <VenueOutageProvider retry={() => undefined} log={() => undefined}>
        <div data-testid="hidden" style={{ display: 'none' }}>
          <ReadProblem failure={DOWN} venueName="TEST Venue" />
        </div>
        <div data-testid="first">
          <ReadProblem failure={first} venueName="TEST Venue" />
        </div>
        <div data-testid="second">
          <ReadProblem failure={DOWN} venueName="TEST Venue" />
        </div>
      </VenueOutageProvider>
    );
    await act(async () => root.render(view(null)));
    expect(host.querySelector('[data-testid="second"] [data-testid="venue-read-problem"]')).not.toBeNull();
    await act(async () => root.render(view(DOWN)));
    expect(host.querySelectorAll('[data-testid="venue-read-problem"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="first"] [data-testid="venue-read-problem"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="hidden"] [data-testid="venue-read-missing"]')).not.toBeNull();
  });

  // Catches: a spent read limit (venue_down with a retry time) read as an outage; both share one code, and only the retry time tells them apart.
  it('a spent read limit says the venue is read again in a moment, not that it is down', async () => {
    await act(async () =>
      root.render(
        <VenueOutageProvider retry={() => undefined} log={() => undefined}>
          <ReadProblem
            failure={{ ...DOWN, message: 'the venue’s rate limit holds reads for 9 s more', retryAfterSeconds: 9 }}
            venueName="TEST Venue"
          />
        </VenueOutageProvider>,
      ),
    );
    expect(host.querySelector('[data-testid="venue-read-problem"]')).toBeNull();
    expect(host.querySelector('[data-testid="venue-read-held"]')?.textContent).toBe('Reading the venue again in a moment…');
  });
});
