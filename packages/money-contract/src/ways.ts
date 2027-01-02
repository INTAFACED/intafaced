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
  /**
   * How long the partner's word counts, in seconds. Then the dollars come back by themselves, whatever it did. Where a partner pays it is a day at least: it may
   * have paid, and a network that stands still takes nobody's word. Whoever wasn't paid gets them back sooner, the moment the partner signs that it didn't.
   */
  readonly waits: number;
  /** How long the partner may still begin to pay, in seconds. After that it is asked to sign that it didn't. */
  readonly begins: number;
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
const HOUR = 60 * MINUTE;
const DAY = 86_400;

/** A new way is its name here and its entry below. */
export const WAY_IDS = ['shop', 'shop-sg', 'shop-th', 'shop-my', 'shop-br', 'shop-in', 'card', 'bill', 'pass'] as const;
export type WayId = (typeof WAY_IDS)[number];
/** A shop in another country, by the code at its till. The partner has the shop's own money, and pays within seconds or not at all. */
const shopIn = (country: string, code: string, also: readonly string[]): WayToPay => ({
  name: `Pay a shop in ${country}`,
  also: ['scan', 'QR code', country, ...also],
  partner: 'shops-abroad',
  currency: { code, decimals: 2 },
  most: '1000',
  waits: DAY,
  begins: 20 * MINUTE,
  says: SAYS,
});
export const WAYS: Readonly<Record<WayId, WayToPay>> = {
  shop: {
    name: 'Pay a shop',
    also: ['QRIS', 'scan', 'QR code', 'rupiah'],
    partner: 'shops-id',
    currency: { code: 'IDR', decimals: 0 },
    most: '1000',
    waits: DAY,
    begins: 20 * MINUTE,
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
    begins: 0,
    says: SAYS,
  },
  bill: {
    name: 'Pay a bill',
    also: ['rent', 'invoice', 'electricity'],
    partner: 'bills',
    currency: null,
    most: '5000',
    waits: 5 * DAY,
    begins: 80 * HOUR,
    says: SAYS,
  },
  /** For a shop that takes nothing of ours. Whoever pays stands at its till, so a supplier has three minutes to begin, and then signs that there is no pass. */
  pass: {
    name: 'Buy a shop pass',
    also: ['gift card', 'voucher', 'shop pass', 'barcode'],
    partner: 'shop-passes',
    currency: null,
    most: '500',
    waits: DAY,
    begins: 200,
    says: {
      ...SAYS,
      held: 'Set aside for {payee}. We’re waiting for the pass.',
      paid: 'Your pass for {payee} is ready.',
      returned: 'No pass was made. The money is back in your wallet.',
    },
  },
};
export const isWay = (name: string): name is WayId => WAY_IDS.some((one) => one === name);

/** What to say of a payment in this state. */
export const saysOf = (id: WayId, state: SpendState, payee: string): string => WAYS[id].says[state].replaceAll('{payee}', payee);

/**
 * How a shop takes money at its till: the other side of the same counter. Cash is no way for somebody to pay out of their wallet, so it stands here and not
 * above. A till reads its buttons from this list, and a new one is its name and its entry.
 */
export const TAKEN_IDS = ['code', 'card', 'cash'] as const;
export type TakenId = (typeof TAKEN_IDS)[number];
export interface WayToTake {
  /** The money of the shops that can take it. */
  readonly currencies: readonly ('USD' | 'IDR')[];
  /** True: it arrives somewhere we can see. False: somebody wrote it down, and it is never added to what arrived. */
  readonly arrives: boolean;
  /** Paid from the code that the till shows for the sale, so it needs no button of its own. */
  readonly from: 'code' | null;
}
export const TAKEN: Readonly<Record<TakenId, WayToTake>> = {
  code: { currencies: ['USD', 'IDR'], arrives: true, from: null },
  card: { currencies: ['USD'], arrives: true, from: 'code' },
  cash: { currencies: ['USD', 'IDR'], arrives: false, from: null },
};
export const takenIn = (currency: 'USD' | 'IDR'): readonly TakenId[] => TAKEN_IDS.filter((one) => TAKEN[one].currencies.includes(currency));
