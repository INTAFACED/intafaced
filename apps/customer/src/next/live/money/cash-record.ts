/** A statement explains a change in free cash, not a change in net worth. A bill changes free cash when reserved. */
import { dec, str, sumOf, ZERO } from '../../../data/decimal';
import { centsDown, centsNear } from '../../base/cents.ts';
import type { CashDay, CashLine, CashMoves } from '../../plug/cash-day';
import type { Moved } from './moved';

type Point = { block: string; at: string; wallet: string; worth: string };
interface NetworkDay {
  day: string;
  opens: Point | null;
  closes: Point | null;
  earned: string | null;
}
interface Change {
  id: string;
  at: string;
  amount: string;
  kind: string;
  name: string | null;
  ref: { is: 'own_move'; id: string } | { is: 'network'; transaction: string } | null;
}
type SpendingDay =
  | { held: false; noAccount?: true | undefined }
  | {
      held: true;
      day: string;
      opening: string;
      closing: string;
      changes: readonly Change[];
      fromAside: readonly Change[];
    };

type Movement = Pick<Moved, 'id' | 'words' | 'at' | 'legs' | 'proof' | 'state' | 'on' | 'where' | 'to' | 'kind'>;
type Result = { why: string } | { statement: CashDay } | { moves: CashMoves };
const DAY = 86_400_000;
const names: Readonly<Record<string, string>> = {
  came: 'Came into Spending',
  sent: 'Paid',
  bill_aside: 'Reserved for a bill',
  bill_back: 'Released from bill',
  bank_aside: 'Reserved for a bank transfer',
  bank_back: 'Bank transfer released',
  shop_aside: 'Shop payment by QRIS',
  shop_back: 'Given back by the shop',
  shop_undone: 'Shop payment came back',
  space_in: 'Moved to Space',
  space_back: 'Back from Space',
  card_held: 'Card hold',
  card_back: 'Back to card',
  bought_free: 'Available in Spending',
  own_wallet: 'To your wallet',
  other: 'Spending',
};
function bankLine(change: Change, action?: string): CashLine {
  const name = change.name?.trim();
  return {
    id: 'bank:' + change.id,
    at: Date.parse(change.at),
    amount: change.amount,
    words: [action ?? names[change.kind] ?? 'Spending', name].filter(Boolean).join(' · '),
  };
}

export function cashRecord(
  day: string,
  bank: SpendingDay | null,
  chain: NetworkDay | null,
  activity: readonly Movement[] | null,
  network: string,
  receipts: readonly { hash: string; at: number; block?: number }[] = [],
): Result {
  const start = Date.parse(day + 'T00:00:00Z'),
    end = start + DAY;
  const within = (at: number) => at >= start && at < end;
  // Only the bank can confirm that this person has no Spending account.
  if (!bank || (bank.held ? bank.day !== day : bank.noAccount !== true)) return { why: 'Spending history is unavailable.' };
  if (!chain || chain.day !== day || !chain.closes) return { why: 'Wallet and savings history is unavailable.' };
  const through = Date.parse(chain.closes.at);
  const block = BigInt(chain.closes.block);
  if (!Number.isFinite(through)) return { why: 'The wallet’s latest reading has no time.' };
  if (!activity) return { why: 'Wallet activity is unavailable.' };
  const first = bank.held ? dec(bank.opening) : ZERO,
    last = bank.held ? dec(bank.closing) : ZERO;
  // Null: nobody can read that midnight any more. It is never worked out from the moves, so such a day has no total.
  const began = chain.opens && chain.earned !== null ? { ...chain.opens, earned: chain.earned } : null;
  const oldWallet = began && dec(began.wallet),
    wallet = dec(chain.closes.wallet),
    oldSavings = began && dec(began.worth),
    savings = dec(chain.closes.worth),
    earned = began && dec(began.earned);
  if (first === null || last === null || first < ZERO || last < ZERO) return { why: 'Spending balances are unavailable.' };
  if (wallet === null || wallet < ZERO || (began && (oldWallet === null || oldWallet < ZERO)))
    return { why: 'The wallet balance is unavailable.' };
  if (savings === null || savings < ZERO || (began && (oldSavings === null || oldSavings < ZERO || earned === null)))
    return { why: 'Savings balances are unavailable.' };
  // The exchange can date a withdrawal before midnight and its delivery afterwards.
  // Use the network receipt for the day and time of the wallet leg.
  const landed = new Map(receipts.map((r) => [r.hash.toLowerCase(), r]));
  const seen = new Set<string>(),
    entries: CashLine[] = [];
  const transfers = new Map<string, Movement[]>();
  let bankChange = ZERO,
    walletChange = ZERO,
    savedChange = ZERO,
    hadSavings = savings > ZERO;
  const duplicate = { why: 'A payment appears twice. Checking Activity again.' };
  for (const m of activity) {
    if (m.on && m.on !== network) continue;
    const receipt = m.proof && landed.get(m.proof.value.toLowerCase());
    const at = receipt?.at ?? m.at;
    if (!within(at)) continue;
    const dollars = m.legs.filter((l) => l.asset === 'USDC');
    const change = (p: 'savings' | 'wallet' | 'spending') => sumOf(dollars.filter((l) => l.where === p).map((l) => l.amount));
    const w = change('wallet'),
      s = change('savings'),
      b = change('spending');
    if (!bank.held && b !== ZERO) return { why: 'Waiting for Spending and Activity to agree.' };
    if (w === ZERO && s === ZERO && b === ZERO) continue;
    // Two blocks can share a second. Even two later payments that net to zero must wait.
    const height = receipt?.block;
    const later = height !== undefined && (!Number.isSafeInteger(height) || BigInt(height) > block);
    if ((at > through || later) && (w !== ZERO || s !== ZERO)) return { why: 'Waiting for the wallet to include the latest transfer.' };
    if (seen.has(m.id)) return duplicate;
    seen.add(m.id);
    if (m.state !== 'done' && (w !== ZERO || s !== ZERO)) return { why: 'Waiting for a wallet transfer to settle.' };
    walletChange += w;
    savedChange += s;
    hadSavings ||= s !== ZERO;
    if (w + s !== ZERO)
      entries.push({
        id: m.id,
        words: m.kind === 'own' && m.where === 'trading' && m.to === 'wallet' ? 'From trading to wallet' : m.words,
        at,
        amount: str(w + s),
      });
    if (m.kind === 'own' && b !== ZERO) {
      const ref = m.where === 'spending' ? m.id.toLowerCase() : m.proof?.value.toLowerCase();
      if (ref) transfers.set(ref, [...(transfers.get(ref) ?? []), m]);
    }
  }
  // Without the opening, a move is still missing if the wallet would have begun below nothing.
  if (oldWallet === null ? wallet < walletChange : oldWallet + walletChange !== wallet)
    return { why: 'The wallet and its activity don’t agree yet.' };
  if (oldSavings !== null && earned !== null && oldSavings + savedChange + earned !== savings)
    return { why: 'Savings and the transfers shown in Activity don’t agree yet.' };
  const fromAside: CashLine[] = [];
  for (const c of bank.held ? bank.changes : []) {
    const line = bankLine(c);
    if (seen.has(line.id)) return duplicate;
    seen.add(line.id);
    const n = dec(c.amount);
    if (n === null || !within(line.at)) return { why: 'A Spending entry is missing its time or amount.' };
    bankChange += n;
    const key = c.ref?.is === 'network' ? c.ref.transaction : c.ref?.is === 'own_move' ? 'spending:' + c.ref.id : null;
    const own = key && transfers.get(key.toLowerCase());
    const m = own && own.length === 1 ? own[0] : undefined;
    if (m && key) {
      transfers.delete(key.toLowerCase());
      if (m.where === 'trading') {
        entries.push(bankLine(c, 'From trading'));
        continue;
      }
      const i = entries.findIndex((e) => e.id === m.id);
      if (i !== -1) {
        const cost = n + dec(entries[i]!.amount)!;
        entries.splice(i, 1);
        if (cost !== ZERO)
          entries.push({
            ...line,
            words: cost < ZERO ? 'Transfer fee · wallet and Spending' : 'Transfer between wallet and Spending',
            amount: str(cost),
          });
        continue;
      }
    }
    entries.push(line);
  }
  if (first + bankChange !== last) return { why: 'Spending and its activity don’t agree yet.' };
  for (const c of bank.held ? bank.fromAside : []) {
    const line = bankLine(c, 'Paid from money set aside');
    if (seen.has(line.id)) return duplicate;
    seen.add(line.id);
    if (!within(line.at) || dec(c.amount) === null) return { why: 'A bill receipt is incomplete.' };
    fromAside.push(line);
  }
  entries.sort((a, b) => a.at - b.at);
  if (oldWallet === null || oldSavings === null || earned === null)
    return {
      moves: {
        day,
        through,
        opening: 'unread',
        ...(hadSavings ? { interestUnread: true as const } : {}),
        changes: entries.map((line) => ({ ...line, amount: str(centsNear(dec(line.amount)!)) })),
        fromAside,
      },
    };
  if (earned !== ZERO)
    entries.push({ id: 'earned', words: earned > ZERO ? 'Savings earned' : 'Savings loss', at: end, amount: str(earned) });
  const change = last - first + wallet - oldWallet + savings - oldSavings;
  if (sumOf(entries.map((line) => dec(line.amount)!)) !== change) return { why: 'The entries don’t explain the change in cash.' };
  // All of it together, rounded down once, as "You can spend" is. Place by place, two halves of a cent would be lost.
  const opening = centsDown(oldWallet + oldSavings + first),
    closing = centsDown(wallet + savings + last);
  // A saving of 1.96 cents can only pay for one cent, as in Savings. Show a carry
  // from an earlier day's fraction separately. The other lines use the monthly rule.
  const changes = entries
    .map((line) => ({ ...line, amount: str(line.id === 'earned' && earned > ZERO ? centsDown(earned) : centsNear(dec(line.amount)!)) }))
    .filter((line) => line.amount !== '0');
  // Only after every pocket reconciles at full precision. As in the monthly statement, show any fractions left by cent rounding.
  const cents = closing - opening - sumOf(changes.map((line) => dec(line.amount)!));
  if (cents !== ZERO)
    changes.push({
      id: 'rounding',
      words: cents < ZERO ? 'Rounding · Pay uses whole cents' : 'Rounding · cents now available',
      at: end,
      amount: str(cents),
    });
  return {
    statement: {
      day,
      through,
      openingCash: str(opening),
      closingCash: str(closing),
      changes,
      ...(earned > ZERO && centsDown(earned) === ZERO ? { underCent: true as const } : {}),
      fromAside,
      walletCash: str(wallet),
      savingsCash: str(savings),
      spendingCash: str(last),
    },
  };
}
