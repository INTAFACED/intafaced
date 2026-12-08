// @vitest-environment happy-dom
import { host, render, found } from '../testing/desk-render.test-util';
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
});
