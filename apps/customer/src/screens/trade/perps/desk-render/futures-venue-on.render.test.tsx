// @vitest-environment happy-dom
import { mockState, host, render, found } from '../testing/desk-render.test-util';
import { afterEach, describe, expect, it } from 'vitest';
import FuturesScreen from '../../futures';

describe('/trade/futures with the venue on (intafaced issue 11379)', () => {
  const futures = () => <FuturesScreen path="/trade/futures" search={location.search} params={{}} />;

  afterEach(() => history.replaceState(null, '', '/'));

  it('opens this desk, on the address’s market', () => {
    history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP');
    render(futures());
    expect(host.querySelector('[data-screen="perps"] [data-testid="perps-bar"]')).not.toBeNull();
    expect(found(host, { kind: 'text', name: 'ETH-PERP' })).toBe(true);
    expect(document.querySelector('[data-testid="perps-alerts"], [data-testid="perps-settings"]')).toBeNull();
  });

  it('reads the venue’s status once for the whole page', () => {
    mockState.statusReaders = 0;
    render(futures());
    expect(host.querySelector('[data-testid="perps-bar"]')).not.toBeNull();
    expect(mockState.statusReaders).toBe(1);
  });

  it.each([
    ['alerts', 'perps-alerts'],
    ['settings', 'perps-settings'],
  ])('the %s link from elsewhere in the app opens the desk with that part open', (part, id) => {
    history.replaceState(null, '', `/trade/futures?open=${part}`);
    render(futures());
    expect(document.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
  });
});
