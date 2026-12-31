/** Isolated exercise. A test chip reserves one voucher before going offline.
 * The two tills can each accept a copy provisionally. Only the first to
 * reconnect can redeem it. There is no connection to a card, bank, or NFC. */
type Till = 'cafe' | 'market';
export function tryTaps() {
  const claims = new Map<Till, 'pending' | 'paid' | 'refused'>();
  let earmarked = 0n;
  let paid = 0n;
  let redeemed: Till | null = null;
  const snapshot = () => ({
    simulated: true as const,
    available: (2000n - earmarked - paid).toString(),
    held: earmarked.toString(),
    paid: paid.toString(),
    cafe: claims.get('cafe') ?? ('idle' as const),
    market: claims.get('market') ?? ('idle' as const),
  });
  return {
    snapshot,
    reserve(minor: string) {
      if (earmarked || paid || !/^[1-9]\d{0,3}$/.test(minor) || BigInt(minor) > 2000n)
        throw new Error('Set aside up to 20 test dollars once.');
      earmarked = BigInt(minor);
      return snapshot();
    },
    tap(till: Till) {
      if (!earmarked || redeemed) throw new Error('You need an unused test voucher.');
      if (!claims.has(till)) claims.set(till, 'pending');
      return snapshot();
    },
    reconnect(till: Till) {
      if (claims.get(till) !== 'pending') return snapshot();
      if (redeemed) claims.set(till, 'refused');
      else {
        redeemed = till;
        paid = earmarked;
        earmarked = 0n;
        claims.set(till, 'paid');
      }
      return snapshot();
    },
  };
}

/** A closed test terminal and simulated handset. No browser NFC or wallet
 * provisioning. Only a request from this particular terminal can be presented. */
export function tryPhone() {
  const bills = new Map<string, { minor: string; state: 'waiting' | 'accepted' | 'declined' }>();
  let left = 2000n;
  let locked = false;
  const view = (id: string) => {
    const bill = bills.get(id);
    if (!bill) throw new Error('Unknown test bill.');
    return { simulated: true as const, id, minor: bill.minor, state: bill.state, left: left.toString() };
  };
  return {
    freeze(value: boolean) {
      locked = value;
    },
    request(id: string, minor: string) {
      if (!/^[a-z0-9-]{1,48}$/i.test(id) || !/^[1-9]\d{0,5}$/.test(minor)) throw new Error('Check the test bill.');
      const old = bills.get(id);
      if (old && old.minor !== minor) throw new Error('Bill changed. Ask for another.');
      if (!old) bills.set(id, { minor, state: 'waiting' });
      return view(id);
    },
    present(id: string, minor: string) {
      const bill = bills.get(id);
      if (!bill || bill.minor !== minor) throw new Error('Review this test amount first.');
      if (bill.state === 'waiting') {
        const amount = BigInt(minor);
        if (locked || left < amount) bill.state = 'declined';
        else {
          left -= amount;
          bill.state = 'accepted';
        }
      }
      return view(id);
    },
    view,
  };
}
