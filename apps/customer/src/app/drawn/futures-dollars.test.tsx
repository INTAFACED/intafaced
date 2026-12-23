// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { DEMO_NOW, demoAnswer } from '../../../tests/demo-world/index.mjs';
import { DEMO_WALLET, walletAnswer } from '../../../tests/demo-world/wallet.mjs';
import { betaRoomList, type BetaRooms } from '../beta-volt';
import { rooms } from '../navigation';
import betaScreens from '../beta-screens.json';
import { rawCustomerText } from './customer-words';
import { renderPart } from './harness';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.useFakeTimers({ toFake: ['Date'], now: DEMO_NOW });

const list: BetaRooms = betaRoomList(betaScreens.rooms, rooms);
/** Picked by address, so a new page of these rooms is drawn here the day it joins the beta. */
const SHOWS_THE_ACCOUNT = [
  ...betaScreens.rooms.filter((room) => !room.includes(':') && /^\/(home|money|trade|wallet|account|uc\/(order|assets))(\/|$)/.test(room)),
  '/money/balance/USDC-PERP?source=venue',
];
const WALLET = {
  info: { uuid: 'demo-wallet', name: 'Demo wallet', icon: '', rdns: 'demo.wallet' },
  provider: {
    request: ({ method }: { method: string }) => {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return Promise.resolve([DEMO_WALLET]);
      if (method === 'eth_chainId') return Promise.resolve('0x66eee');
      return Promise.reject(new Error(`the demo wallet does not answer ${method}`));
    },
  },
};
window.addEventListener('eip6963:requestProvider', () =>
  window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: WALLET })),
);

/** What the demo account doesn't have: cross margin, a deposit still being confirmed and a withdrawal still being paid. */
const CROSS = {
  state: 'healthy',
  equity: '25443.42',
  maintenanceMargin: '616.63',
  marginRatio: { known: true, value: '0.0242' },
  liquidationEquity: '616.63',
  rule: 'The exchange closes the account when its equity falls below its maintenance margin.',
};
const busier = (href: string, answer: ReturnType<typeof demoAnswer>): ReturnType<typeof demoAnswer> => {
  const { pathname } = new URL(href);
  if (!answer || answer.status !== 200) return answer;
  const json = structuredClone(answer.json) as { value: Record<string, unknown> & Record<string, unknown>[] };
  if (pathname === '/api/v1/venue/account-summary') Object.assign(json.value, { cross: CROSS, marginMode: 'cross' });
  if (pathname === '/api/v1/venue/deposits') Object.assign(json.value[0]!, { status: 'confirming', confirmations: 3 });
  if (pathname === '/api/v1/venue/withdrawals') Object.assign(json.value[0]!, { asset: 'USDC-PERP', status: 'pending', txHash: undefined });
  return { ...answer, json };
};
const draw = (route: string) => {
  vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
  const world = { signedIn: true, now: DEMO_NOW, room: route };
  return renderPart({
    name: route,
    route,
    now: DEMO_NOW,
    prepare: () => sessionStorage.setItem('if.web3.wallet', WALLET.info.rdns),
    answer: ({ href, method, body }) =>
      busier(
        href,
        walletAnswer(href, method, { now: DEMO_NOW, status: demoAnswer('/api/v1/venue/status', 'GET', '', world) }) ??
          demoAnswer(href, method, body, world),
      ),
  });
};

/** The exchange calls the dollars in the futures account USDC-PERP. To a person they are USDC, on every page that shows the account. */
describe("a page drawn from an account with money in futures never shows the exchange's own name for its dollars", () => {
  it.each(SHOWS_THE_ACCOUNT)(
    '%s',
    async (route) => {
      const html = await draw(route);
      expect(html, `${route} never finished loading`).not.toContain('<!-- never settled -->');
      expect(rawCustomerText(route, html)).toEqual([]);
    },
    120_000,
  );
});
