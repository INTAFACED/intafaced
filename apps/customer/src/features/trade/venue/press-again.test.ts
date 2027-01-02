import { expect, it } from 'vitest';
import { preparedAnswerSchema, submitAnswerSchema } from '@intafaced/contracts/trade-venue-door';
import { createApiClient } from '../../../shared/api';
import type { VenueIntent } from '../venue-api';
import { createVenueActions, keyOf, type Acting } from './send-action';
import { withdraw } from './approvals.testkit';
import { deskMemory } from './send-memory';

const OWNER = '0x1111111111111111111111111111111111111111';
const AT = '2026-12-24T02:00:00.000Z';
const TYPED = {
  domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: `0x${'0'.repeat(40)}` },
  types: { Agent: [{ name: 'source', type: 'string' }] },
  primaryType: 'Agent',
  message: { source: 'b' },
};
const accepted = { definite: true, accepted: true, venueRef: null, order: null, asOf: AT };
const partial = <T>(x: Partial<T>): T => x as T;
type Door = 'answers' | 'answer lost' | 'still under way' | 'not sent';

/** Our service, which keeps one row for each key, behind a door that can lose an answer or never pass a call on. */
function world() {
  const rows = new Map<string, { signed: boolean; done: boolean }>();
  const sent: string[] = [];
  const door = { prepare: 'answers' as Door, submit: 'answers' as Door };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const api = createApiClient({
    fetch: async (url, init) => {
      const step = String(url).endsWith('/submit') ? 'submit' : 'prepare';
      if (door[step] === 'not sent') return reply({ code: 'edge.not_sent', message: 'TEST not sent', sent: false }, 503);
      const { actionKey: key, kind } = JSON.parse(String(init?.body)) as { actionKey: string; kind?: string };
      const row = rows.get(key);
      if (step === 'prepare') {
        rows.set(key, row ?? { signed: false, done: false });
        return reply({
          actionKey: key,
          prepared: {
            venueId: 'hl',
            signer: { role: 'owner', address: OWNER },
            nonce: '7',
            venueClientOrderId: null,
            typedData: kind === 'withdraw' ? withdraw(OWNER, '100') : TYPED,
            digest: `0x${'cd'.repeat(32)}`,
          },
          reused: row !== undefined,
          signed: row?.signed ?? false,
          lastOutcome: row?.done ? accepted : null,
        });
      }
      if (!row!.signed) sent.push(key);
      rows.set(key, { signed: true, done: door.submit !== 'still under way' });
      if (door.submit !== 'answers') throw new Error('TEST: the app gave up on it');
      return reply({ actionKey: key, outcome: accepted, readBack: null });
    },
  });
  const venue = {
    prepare: ({ intent }: { intent: VenueIntent }) =>
      api.rest('/venue/prepare', preparedAnswerSchema, {
        method: 'POST',
        body: { actionKey: keyOf(intent, undefined), kind: intent.kind },
      }),
    submit: (actionKey: string, signature: unknown) =>
      api.rest('/venue/submit', submitAnswerSchema, { method: 'POST', body: { actionKey, signature } }),
  };
  const acting: Acting = {
    owner: OWNER,
    on: { venueId: 'hl', test: true },
    venue: partial<Acting['venue']>(venue as Partial<Acting['venue']>),
    sign: async () => ({ status: 'signed', signature: '0xowner' }),
    connect: async () => ({ ok: true }) as never,
    session: () => null,
    say: (words) => words,
  };
  /** Another one is the same page loaded again: it remembers nothing. */
  const page = () =>
    createVenueActions(
      () => acting,
      deskMemory(() => null),
    );
  return { door, sent, page };
}

const ORDER = {
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'buy',
  type: 'limit',
  amount: '0.001',
  price: '1000',
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: 'TEST:order',
  builderFee: null,
} as const;
const TRANSFER = {
  kind: 'spot_perps_transfer',
  direction: 'perps_to_spot',
  asset: 'USDC',
  amount: '13',
  moveKey: 'TEST:transfer',
} as const;
const WITHDRAWAL = {
  kind: 'withdraw',
  asset: 'USDC-PERP',
  amount: '100',
  destination: OWNER,
  withdrawalKey: 'TEST:withdrawal',
} as const;
let asked = 0;
/** Each test asks for something new: a page remembers what it heard nothing of for as long as it is open. */
const ALL: [string, () => VenueIntent][] = [
  ['order', () => ({ ...ORDER, clientOrderKey: `TEST:order:${++asked}` }) as never],
  ['transfer', () => ({ ...TRANSFER, moveKey: `TEST:transfer:${++asked}` }) as never],
  ['withdrawal', () => ({ ...WITHDRAWAL, withdrawalKey: `TEST:withdrawal:${++asked}` }) as never],
];

// Catches: a second press after "no answer" sending the same thing twice, or calling the first one refused because the second
// went nowhere, after which a screen forgets its key and the third press is a new one (#17295). Types see a plain refusal.
it.each(ALL)('the %s goes out once, however often it is pressed while a new version starts', async (_name, make) => {
  const intent = make();
  const { door, sent, page } = world();
  const { run, resend } = page();
  door.submit = 'still under way';
  expect(await run(intent)).toMatchObject({ kind: 'unknown' });

  door.prepare = 'not sent';
  expect(await run(intent)).toMatchObject({ kind: 'unknown' });
  expect(await resend(intent)).toMatchObject({ kind: 'unknown' });
  door.prepare = 'answers';
  door.submit = 'not sent';
  expect(await resend(intent)).toMatchObject({ kind: 'unknown' });
  expect(await run(intent)).toMatchObject({ kind: 'unknown' });

  door.submit = 'answers';
  expect(await resend(intent)).toMatchObject({ kind: 'outcome', outcome: { accepted: true } });
  expect(await run(intent)).toMatchObject({ kind: 'outcome', reused: true });
  expect(sent).toEqual([keyOf(intent, undefined)]);
});

it.each(ALL)('the %s whose answer came too late is found by the next press, not sent again', async (_name, make) => {
  const intent = make();
  const { door, sent, page } = world();
  const { run } = page();
  door.submit = 'answer lost';
  expect(await run(intent)).toMatchObject({ kind: 'unknown' });
  expect(await run(intent)).toMatchObject({ kind: 'outcome', reused: true });
  expect(sent).toHaveLength(1);
});

it.each(ALL)('the %s that was never sent says so, and the next press sends the one', async (_name, make) => {
  const intent = make();
  const { door, sent, page } = world();
  const { run } = page();
  for (const step of ['prepare', 'submit'] as const) {
    door[step] = 'not sent';
    expect(await run(intent)).toMatchObject({ kind: 'refused', code: 'trade.venue_prepare_unread' });
    door[step] = 'answers';
  }
  expect(sent).toEqual([]);
  expect(await run(intent)).toMatchObject({ kind: 'outcome', outcome: { accepted: true } });
  expect(sent).toHaveLength(1);
});

it('a page loaded again still doesn’t know what became of it when its second try was never sent', async () => {
  const { door, page } = world();
  const before = page();
  door.submit = 'still under way';
  await before.run(ORDER);
  door.submit = 'not sent';
  const signature = before.keptSignature(ORDER.clientOrderKey)!;
  expect(await page().resend(ORDER, { signature: { ...signature, signature: '0xafter-reload' } })).toMatchObject({ kind: 'unknown' });
});
