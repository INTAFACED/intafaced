/**
 * THE ONE PLACE THAT SAYS WHAT A WAY TO PAY IS: what somebody can do with the dollars in their own wallet besides paying a person. Home, Money, Activity and
 * Search read it from here, and the service that holds the payment takes its limits from here, so a new way is one entry and no edit of a screen.
 */

/**
 * - `to_sign`: nothing has left.
 * - `sending`: signed, and not in our contract yet.
 * - `held`: the dollars wait in our contract. Only now a partner is asked to pay.
 * - `paid`: the partner has made it. This is the only state in which anybody may say "Paid".
 * - `returned`: it was not made, and the dollars are in the same wallet again.
 * - `missed`: it never left.
 * - `unclear`: the network can't be seen, so nobody knows.
 */
export const SPEND_STATES = ['to_sign', 'sending', 'held', 'paid', 'returned', 'missed', 'unclear'] as const;
export type SpendState = (typeof SPEND_STATES)[number];

export interface WayToPay {
  /** What the person does, as a button or a line in Search says it. */
  readonly name: string;
  /** Another word somebody may type for it. */
  readonly also: readonly string[];
  /** Who makes the payment, by the name that the settings give their wallet. Null: whoever is paid gets the dollars at once. */
  readonly partner: string | null;
  /** What whoever is paid gets, with the number of its decimals. Null: dollars. */
  readonly currency: { readonly code: string; readonly decimals: number } | null;
  /** The most dollars of one payment. The limit of 24 hours holds besides. */
  readonly most: string;
  /** How long the dollars may wait for the partner, in seconds. Then they come back by themselves. */
  readonly waits: number;
  /** One sentence for each state. `{payee}` is whoever is paid. */
  readonly says: Readonly<Record<SpendState, string>>;
}

const SAYS: WayToPay['says'] = {
  to_sign: 'Not paid yet. Nothing has left your wallet.',
  sending: 'Leaving your wallet.',
  held: 'Set aside for {payee}. We’re waiting to hear that it arrived.',
  paid: 'Paid to {payee}.',
  returned: 'Not paid. The money is back in your wallet.',
  missed: 'Not paid. Nothing left your wallet.',
  unclear: 'We can’t see right now whether it is paid. Don’t pay again yet.',
};
const MINUTE = 60;
const DAY = 86_400;

export const WAYS = {
  shop: {
    name: 'Pay a shop',
    also: ['QRIS', 'scan', 'QR code', 'rupiah'],
    partner: 'shops-id',
    currency: { code: 'IDR', decimals: 0 },
    most: '1000',
    waits: 30 * MINUTE,
    says: SAYS,
  },
  card: {
    name: 'Pay with your card',
    also: ['tap', 'card'],
    partner: null,
    currency: null,
    most: '1000',
    waits: 0,
    says: SAYS,
  },
  bill: {
    name: 'Pay a bill',
    also: ['rent', 'invoice', 'electricity'],
    partner: 'bills',
    currency: null,
    most: '5000',
    waits: 5 * DAY,
    says: SAYS,
  },
} as const satisfies Readonly<Record<string, WayToPay>>;
export type WayId = keyof typeof WAYS;
export const isWay = (name: string): name is WayId => Object.hasOwn(WAYS, name);
export const WAY_IDS = Object.keys(WAYS).filter(isWay);
export const wayOfSpend = (id: WayId): WayToPay => WAYS[id];

/** What to say of a payment in this state. */
export const saysOf = (id: WayId, state: SpendState, payee: string): string => WAYS[id].says[state].replaceAll('{payee}', payee);
