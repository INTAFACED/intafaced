// What the owner's file says in a rehearsal with the payment rooms (tooling/launch/rooms.yml).
/** Where the first contract of this chain's first account lies, always. */
export const DOLLARS = '0x5fbdb2315678afecb367f032d93f642f64180aa3';
const NODE = 'http://chain:8545';

export function roomsSettings({ env, own }) {
  env.ROOMS = 'personal-pay';
  env.GET_PAID = 'on';
  Object.assign((own['svc-get-paid'] ??= {}), {
    GET_PAID_CHAIN_ID: '84532',
    GET_PAID_RPC_URL: NODE,
    GET_PAID_TOKEN: DOLLARS,
    GET_PAID_TRADING_PAYS_FROM: 'none',
  });
  Object.assign((own['svc-personal-pay'] ??= {}), { PERSONAL_PAY_RPC_URL: NODE, PERSONAL_PAY_TOKEN: DOLLARS });
}
