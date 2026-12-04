// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A wallet made on a laptop is the phone's too. On a desk, the signed-in person's own made wallet connects
 * itself when nothing else is connected or being restored, once per tab, so a person who disconnects it keeps that.
 */
const own = { info: { uuid: 'own', name: 'INTAFACED wallet (TEST)', icon: '', rdns: 'com.intafaced.wallet' }, provider: {} };
const other = { info: { uuid: 'other', name: 'TEST Wallet', icon: '', rdns: 'test.wallet' }, provider: {} };
const state = {
  status: 'disconnected' as string,
  wallets: [] as (typeof own)[],
  problem: null as string | null,
  connected: null as typeof own | null,
  address: null as string | null,
  chainId: null as number | null,
  guard: null as { ok: boolean } | null,
  connect: vi.fn(async () => {}),
  switchNetwork: vi.fn(async () => {}),
};
const ADDRESS = '0x00000000000000000000000000000000000000aa';
const APP_CHAIN = 84532;
/** Connected to `entry` on `chainId`, where the desk signs on 421614. */
function connectedTo(entry: typeof own, chainId: number) {
  state.status = 'connected';
  state.connected = entry;
  state.address = ADDRESS;
  state.chainId = chainId;
  state.guard = chainId === 421614 ? { ok: true } : { ok: false };
}
vi.mock('../../protocol', () => ({ EMBEDDED_WALLET_RDNS: 'com.intafaced.wallet', useWallet: () => state }));

let host: HTMLDivElement;
let root: Root;
let useOwnMadeWalletConnectedOnEveryDevice: () => void;
function Desk() {
  useOwnMadeWalletConnectedOnEveryDevice();
  return null;
}
const render = () => act(() => root.render(<Desk />));
beforeEach(async () => {
  vi.resetModules();
  ({ useOwnMadeWalletConnectedOnEveryDevice } = await import('./own-wallet'));
  sessionStorage.clear();
  state.status = 'disconnected';
  state.wallets = [];
  state.problem = null;
  state.connected = null;
  state.address = null;
  state.chainId = null;
  state.guard = null;
  state.connect.mockClear();
  state.switchNetwork.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the person’s own made wallet on a desk', () => {
  it('connects itself on a device where nothing is connected, as soon as it is announced', () => {
    state.wallets = [other];
    render();
    expect(state.connect).not.toHaveBeenCalled();
    state.wallets = [other, own];
    render();
    expect(state.connect).toHaveBeenCalledTimes(1);
    expect(state.connect).toHaveBeenCalledWith(own);
  });

  it('waits while another wallet is being restored, and leaves a connected one alone', () => {
    state.wallets = [own];
    state.status = 'restoring';
    render();
    state.status = 'connected';
    render();
    expect(state.connect).not.toHaveBeenCalled();
  });

  it('is tried once per tab: disconnected afterwards, or after a reload, it stays disconnected', async () => {
    state.wallets = [own];
    render();
    expect(state.connect).toHaveBeenCalledTimes(1);
    state.status = 'connected';
    render();
    state.status = 'disconnected';
    render();
    expect(state.connect).toHaveBeenCalledTimes(1);
    // A reload: the page's own memory is gone, the tab's is not.
    act(() => root.unmount());
    vi.resetModules();
    ({ useOwnMadeWalletConnectedOnEveryDevice } = await import('./own-wallet'));
    root = createRoot(host);
    render();
    expect(state.connect).toHaveBeenCalledTimes(1);
  });

  it('does not retry after a refused connect', () => {
    state.wallets = [own];
    state.problem = 'The wallet refused.';
    render();
    expect(state.connect).not.toHaveBeenCalled();
  });

  // A new tab starts the own wallet on the app's network, where the desk hides the trader's open position until they
  // press Switch network.
  it('puts the own wallet on the desk’s network once it is connected on another, with no press', () => {
    state.wallets = [own];
    render();
    expect(state.connect).toHaveBeenCalledTimes(1);
    connectedTo(own, APP_CHAIN);
    render();
    expect(state.switchNetwork).toHaveBeenCalledTimes(1);
    connectedTo(own, 421614);
    render();
    render();
    expect(state.switchNetwork).toHaveBeenCalledTimes(1);
  });

  it('puts it on the desk’s network when it came back connected on another, and asks once per network found on', () => {
    state.wallets = [own];
    connectedTo(own, APP_CHAIN);
    render();
    render();
    expect(state.connect).not.toHaveBeenCalled();
    expect(state.switchNetwork).toHaveBeenCalledTimes(1);
  });

  it('leaves another wallet’s network to the person, and does nothing on the desk’s network', () => {
    state.wallets = [other, own];
    connectedTo(other, APP_CHAIN);
    render();
    expect(state.switchNetwork).not.toHaveBeenCalled();
    connectedTo(own, 421614);
    render();
    expect(state.switchNetwork).not.toHaveBeenCalled();
  });
});
