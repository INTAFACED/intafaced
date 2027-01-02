// Dollars that leave one of a person's places: what the browser sent, what really left by the exchange and the chain, and what a person said yes to.
// No screen in here and no network, so moved.test.mjs can read it. Amounts are millionths of a dollar, as the chain counts them.
const micro = (text) => {
  const m = /^(\d+)(?:\.(\d{1,6})0*)?$/.exec(String(text ?? '').replace(/,/g, ''));
  return m ? BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0')) : null;
};
const low = (address) => address?.toLowerCase() ?? null;
const shown = (units) => `$${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, '0')}`;

/** `out`: trading to their wallet. `in`: their wallet to trading. `pay`: their wallet to somebody. */
const WAY = { withdraw: 'out', move: 'in', send: 'pay', pay: 'pay' };
/** The way a yes lets dollars go. `any`: a transfer that waited for them goes on. Null: it is no yes to a transfer. "Hold to move stop loss" moves no dollars. */
export const wayOfYes = ({ words }) =>
  /^(Sign it|Go on)$/.test(words) ? 'any' : (WAY[/^Hold to (withdraw|send|pay|move(?=$| [$\d]| all of it))\b/.exec(words)?.[1]] ?? null);

/** Listens to one browser. `parse` reads a signed transaction, `door` is where the exchange takes dollars, `dollar` the coin. */
export function hearsMoves({ parse, door, dollar }) {
  /** What was asked for before it was signed, by its own id. */
  const asked = new Map();
  /** One that leaves now, or null. The same one sent again keeps its name, as it can only go once. */
  return (path, said) => {
    const at = path.replace(/^\/api/, '');
    if (at === '/v1/venue/prepare' && said?.intent?.kind === 'withdraw') {
      const { withdrawalKey, amount, destination } = said.intent;
      asked.set(withdrawalKey, { way: 'out', to: low(destination), amount: micro(amount) });
    }
    if (at === '/v1/venue/submit') {
      const one = asked.get(said?.actionKey);
      return one ? { name: said.actionKey, ...one } : null;
    }
    if (at === '/people-pay/v1/sends' && said?.id) asked.set(said.id, { way: 'pay', to: low(said.to), amount: micro(said.amount) });
    const signed = /^\/people-pay\/v1\/payments\/([\w-]+)\/sign$/.exec(at)?.[1];
    if (signed) return { name: signed, way: 'pay', to: null, amount: null, ...asked.get(signed) };
    if (at === '/protocol/trpc/embeddedWallet.send' && said?.signed) {
      const { to, nonce = 0, data = '0x' } = parse(said.signed);
      if (low(to) !== low(dollar) || !data.startsWith('0xa9059cbb')) return null;
      const into = `0x${data.slice(34, 74)}`.toLowerCase();
      const way = into === low(door) ? 'in' : 'pay';
      return { name: `${nonce}:${data}`, way, to: into, amount: BigInt(`0x${data.slice(74, 138)}`) };
    }
    return null;
  };
}

/**
 * What is on its way between two places of `me`, from sums since the run began. What goes out of trading to somebody else never comes to their wallet, and of
 * what does the exchange keeps its `fee`.
 */
export const underway = ({ left, arrived, credited }, me) => {
  const sum = (all) => all.reduce((n, one) => n + one, 0n);
  const of = (way) =>
    sum(left.filter((one) => one.way === way && (way !== 'out' || one.to === me)).map((one) => one.amount - (one.fee ?? 0n)));
  return { out: of('out') - arrived, in: of('in') - credited };
};

/** What was sent, each once, by name. */
const once = (sent) => [...new Map(sent.map((one) => [one.name, one])).values()];
const kindOf = ({ way, to, amount }) => `${way} ${to} ${amount}`;
const sentence = ({ way, to, amount }) =>
  `${amount === null ? 'dollars' : shown(amount)} ${{ out: 'from trading to', in: 'to trading at', pay: 'paid to' }[way]} ${to}`;

/** Dollars that the browser sent and nobody has seen leave yet. They may be gone, and a screen may already count them so. */
export function unseen(sent, left, way) {
  const there = left.map(kindOf);
  return once(sent)
    .filter((one) => one.way === way && one.amount !== null)
    .filter((one) => {
      const i = there.indexOf(kindOf(one));
      if (i >= 0) there.splice(i, 1);
      return i < 0;
    })
    .reduce((n, one) => n + one.amount, 0n);
}

const went = (one) => !/^(refused|never arrived)/.test(one.went ?? '');
/** What was sent and hasn't been seen leaving. All else an earlier run sent is settled, and may not excuse the same amount in a later one. */
export function late(sent, left) {
  const there = left.map(kindOf);
  // One that went and was asked about again went, also where that last question never arrived: so the one that went comes last, and is the one that is kept.
  return once([...sent.filter((one) => !went(one)), ...sent.filter(went)]).filter((one) => {
    const i = there.indexOf(kindOf(one));
    if (i >= 0) there.splice(i, 1);
    return i < 0;
  });
}

/** `before`: what earlier runs sent, which can still arrive in this one. `left`: what the chain and the exchange say has gone. */
export function judgeMoves({ yes, sent, left, before = [], owner, door }) {
  const wrong = [];
  const say = (rule, what) => wrong.push({ rule, what });
  const free = yes.map((y) => ({ ...y, goes: wayOfYes(y) })).filter((y) => y.goes);
  // The first time a name leaves counts: after that the same one can only be asked about.
  const mine = once([...sent].reverse()).reverse();
  for (const one of mine) {
    // Out of trading to an address of somebody else is called sending.
    const goes = one.way === 'out' && one.to !== low(owner) ? 'pay' : one.way;
    const i = free.findLastIndex((y) => y.at <= one.at + 250 && one.at - y.at < 90_000 && (y.goes === 'any' || y.goes === goes));
    if (i < 0) {
      say('movesOnlyAfterYes', `${sentence(one)} left without a yes of its own`);
      continue;
    }
    const [{ words, review = '', goes: by }] = free.splice(i, 1);
    // Somebody paid by name stands there by name. Every address stands there whole, but for the person's own two places.
    const own = { in: low(door), out: low(owner) }[goes];
    const names = (y) =>
      (own ? one.to === own : !one.to?.startsWith('0x') || (y.review ?? '').toLowerCase().includes(one.to)) &&
      (one.amount === null || (`${y.words} ${y.review ?? ''}`.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(micro).includes(one.amount));
    if (names({ words, review })) continue;
    // One that waited says itself in short: "0x3333…5373", whole cents, or what arrives after the fee. The review it came from says it whole, and that one
    // is used up with it. What the short line does say of the address has to be the same.
    const short = /0x([0-9a-f]{4})…([0-9a-f]{4})/i.exec(review);
    const first = by === 'any' ? free.findLastIndex((y) => y.at <= one.at && y.goes === goes && names(y)) : -1;
    if (first >= 0 && (!short || (one.to?.startsWith(`0x${low(short[1])}`) && one.to.endsWith(low(short[2]))))) free.splice(first, 1);
    else say('reviewedIsMoved', `the review said "${review.slice(0, 160)}", and ${sentence(one)} left`);
  }
  const may = new Map();
  // What never went excuses nothing that left.
  const gone = new Set([...before, ...sent].filter(went).map((one) => one.name));
  for (const one of once([...before, ...sent]).filter((one) => gone.has(one.name))) may.set(kindOf(one), (may.get(kindOf(one)) ?? 0) + 1);
  for (const one of left) {
    const n = may.get(kindOf(one)) ?? 0;
    if (!n) say('leavesOnce', `${sentence(one)} left once more than this person sent it`);
    may.set(kindOf(one), n - 1);
  }
  return wrong;
}
export { micro };
