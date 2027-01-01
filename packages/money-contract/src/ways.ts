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

/** A new way is its name here and its entry below. */
export const WAY_IDS = ['shop', 'shop-sg', 'shop-th', 'shop-my', 'shop-br', 'shop-in', 'card', 'bill'] as const;
export type WayId = (typeof WAY_IDS)[number];
/** A shop in another country, by the code at its till. The partner has the shop's own money, and pays within seconds or not at all. */
const shopIn = (country: string, code: string, also: readonly string[]): WayToPay => ({
  name: `Pay a shop in ${country}`,
  also: ['scan', 'QR code', country, ...also],
  partner: 'shops-abroad',
  currency: { code, decimals: 2 },
  most: '1000',
  waits: 30 * MINUTE,
  says: SAYS,
});
export const WAYS: Readonly<Record<WayId, WayToPay>> = {
  shop: {
    name: 'Pay a shop',
    also: ['QRIS', 'scan', 'QR code', 'rupiah'],
    partner: 'shops-id',
    currency: { code: 'IDR', decimals: 0 },
    most: '1000',
    waits: 30 * MINUTE,
    says: SAYS,
  },
  'shop-sg': shopIn('Singapore', 'SGD', ['PayNow', 'SGQR']),
  'shop-th': shopIn('Thailand', 'THB', ['PromptPay', 'baht']),
  'shop-my': shopIn('Malaysia', 'MYR', ['DuitNow', 'ringgit']),
  'shop-br': shopIn('Brazil', 'BRL', ['Pix', 'real']),
  'shop-in': shopIn('India', 'INR', ['UPI', 'rupee']),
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
};
export const isWay = (name: string): name is WayId => WAY_IDS.some((one) => one === name);

/** What to say of a payment in this state. */
export const saysOf = (id: WayId, state: SpendState, payee: string): string => WAYS[id].says[state].replaceAll('{payee}', payee);
