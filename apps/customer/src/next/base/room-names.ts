/** What the rooms that came later are called, by their address. Here, because a room that isn't open says its name too, and is in no list then. */
export const ROOM_NAMES = {
  till: 'Take a payment',
  shop: 'Your shop',
  pay: 'Pay',
  passes: 'Shop passes',
  'get-paid': 'Get paid',
  payouts: 'Payout desk',
  card: 'Card',
  ai: 'Your AI',
  savings: 'Savings',
  borrow: 'Borrow',
  limits: 'What can leave',
  group: 'Trading group',
  fees: 'Fees',
} as const;
export const roomName = (name: string): string => (Object.hasOwn(ROOM_NAMES, name) ? ROOM_NAMES[name as keyof typeof ROOM_NAMES] : '');
