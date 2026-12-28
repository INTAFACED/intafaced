/**
 * Several steps with one amount or one price each: "if sol drops to 57 close half, at 55 close the rest", "long 100 btc, 50 eth and 25 sol, stop 5 percent
 * each". Every step is written out as a wish of its own, before any reader sees it. Where a word is left that belongs to none of them, all of it stays as
 * it was said.
 */
import type { MarketId } from '../../plug';
import { mul, ONE, ZERO, type Amount, type Mine } from './seen';
import type { Coin, Figure } from './talk-words';

const IS = /^(M|[NDSCXR])(\d+)$/,
  /** What only holds a step together. */
  FILLS =
    /^(?:if|when|once|wenn|sobald|falls|as|soon|it|its|he|er|es|sie|the|my|den|die|das|dem|der|mein\w*|of|von|vom|on|at|to|bei|auf|zu|for|fuer|i|ich|me|mir|please|bitte|just|mal|dann|then|goes|go|gets|get|gets|hits|reaches|drops|falls|rises|climbs|is|ist|geht|mit|with|faellt|steigt|erreicht|kommt|down|up|runter|hoch|rauf|back|over|under|above|below|ueber|unter|price|kurs|coins?|stueck|last|letzten?|trade|position|long|short|can|you|let|lass)$/,
  OUT =
    /^(?:close|sell|take|exit|dump|cash|out|off|raus|zu|weg|verkauf\w*|schliess\w*|nimm|mach|profit|gewinn|mitnehmen|dicht|cover|tp|bank|book)$/,
  REST = /^(?:rest|remainder|remaining|others?|uebrige\w*|all|alles|everything|lot|whole|ganze\w*)$/;

/** "If btc goes to 52 sell half, if it goes to 47 sell all": each price with its part. */
function stages(s: Mine, text: string, figures: Figure[], coins: readonly Coin[], mark: (id: MarketId) => Amount | null): string {
  const names = [...new Set((text.match(/ M\d+(?= )/g) ?? []).map((x) => x.trim()))],
    ms = names.length === 1 ? coins[Number(names[0]!.slice(1))]?.ms : undefined,
    p = ms && s.pos.find((x) => ms.some((m) => m.id === x.market)),
    now = p && mark(p.market);
  if (!p || !now) return text;
  const steps: { price?: Amount; part?: string; all?: boolean }[] = [{}];
  let closes = false,
    prices = 0;
  for (const w of text.trim().split(' ')) {
    const step = steps.at(-1)!,
      m = IS.exec(w);
    if (/^(?:,|;|\.|and|und|then|dann)$/.test(w)) {
      if (step.price !== undefined && (step.part || step.all)) steps.push({});
    } else if (m && m[1] !== 'M') {
      const f = figures[Number(m[2])]!,
        at = m[1] === 'N' || m[1] === 'D' ? [f.v, f.v * 1000n, ...f.or].find((v) => v * 3n > now * 2n && v * 2n < now * 3n) : undefined;
      // A step that has both already, and no comma before the next one.
      if (step.price !== undefined && (step.part || step.all)) steps.push({});
      const on = steps.at(-1)!;
      if (at !== undefined && on.price === undefined) {
        on.price = at;
        prices++;
      } else if (!on.part && !on.all && (m[1] === 'S' || m[1] === 'C')) on.part = `${w} of`;
      else if (!on.part && !on.all && m[1] === 'N' && f.v <= p.size && !f.or.length)
        on.part = `N${figures.push({ is: 'N', v: f.v, or: [] }) - 1}`;
      else return text;
    } else if (m) continue;
    else if (REST.test(w)) {
      if (step.part || step.all) return text;
      step.all = true;
    } else if (OUT.test(w)) closes = true;
    else if (!FILLS.test(w) && !/^[.!]$/.test(w)) return text;
  }
  while (steps.length && steps.at(-1)!.price === undefined && !steps.at(-1)!.part && !steps.at(-1)!.all) steps.pop();
  if (!closes || steps.length < 2 || prices !== steps.length || steps.some((x) => x.price === undefined || (!x.part && !x.all)))
    return text;
  return ` ${steps
    .map((x) => {
      const at = `N${figures.push({ is: 'N', v: x.price!, or: [] }) - 1}`;
      return x.all && x.price! > now !== (p.dir === 1)
        ? `set the stop of ${names[0]!} to ${at}`
        : `close ${x.part ? `${x.part} ` : ''}${names[0]!} at ${at}`;
    })
    .join(' and ')} `;
}

const HEADS =
    /^(?:please|bitte|i|id|like|want|to|ich|will|moechte|wuerd\w*|gern\w*|go|geh|gehe|just|mal|ok|okay|so|lets|open|put|get|me|mir|a|the|nen|einen|for|fuer|mit|with|on|in|auf|into|of|worth|dollars?|bucks|each|je|jeweils)$/,
  ENDS =
    /^((?: (?:,|and|und|with|mit|a|an|the|einem|nem|all|alle|each|jeweils|for|on|bei|at))*)((?: (?:(?:stops?|stopps?|sl|sls|targets?|ziele?|tp|tps)(?: (?:at|of|bei|von|auf|to))* [CR]\d+|[CR]\d+ (?:stops?|stopps?|sl|sls|targets?|ziele?|tp|tps)|X\d+)(?: (?:,|and|und|with|mit|each|jeweils|a|an|leverage|hebel|away|weg|on|for|bei|fuer|all|alle|of|them|both|beide\w*|je))*){0,3}) $/;
/** "Long 100 btc, 50 eth and 25 sol, stop 5 percent each", "long btc and eth, 100 and 50". */
function pairs(
  text: string,
  figures: Figure[],
  same: (a: string, b: string) => boolean,
  worth: (m: string, v: Amount) => Amount | null,
  own: Amount,
): string {
  const words = text.trim().split(' '),
    sides = new Set(
      words.flatMap((w) =>
        /^short\w*$/.test(w) ? ['short'] : /^long\w*$/.test(w) ? ['long'] : /^(?:buy|kauf\w*)$/.test(w) ? ['buy'] : [],
      ),
    );
  if (
    sides.size !== 1 ||
    / (?:my|mein\w*|close|sell|verkauf\w*|schliess\w*|if|when|wenn|at|bei|coins?|stueck|shares?|split|total|zusammen|insgesamt|order|margin|no|nee|nein|sorry|not|nicht) (?!C)/.test(
      text,
    )
  )
    return text;
  const side = [...sides][0]!,
    got: { m?: string; n?: string; front?: boolean }[] = [];
  let i = 0;
  const isSide = (w: string): boolean => /^(?:short\w*|long\w*|buy|kauf\w*)$/.test(w);
  for (; i < words.length; i++) {
    const w = words[i]!,
      last = got.at(-1);
    if (/^M\d+$/.test(w)) {
      if (last && !last.m) last.m = w;
      else got.push({ m: w });
    } else if (/^[ND]\d+$/.test(w)) {
      // "Btc and eth, 100 and 50": in the order they were named.
      const open = got.findIndex((x) => !x.n);
      if (got.length > 1 && open >= 0 && got.every((x) => x.m) && !got.some((x, k) => k < open && !x.n)) got[open]!.n = w;
      else if (last?.m && !last.n) last.n = w;
      else got.push({ n: w, front: true });
    } else if (!(isSide(w) || HEADS.test(w) || /^(?:,|and|und|\.)$/.test(w))) break;
    if (/^(?:with|mit)$/.test(w) && /^(?:[CRX]\d+|an?|stops?|stopp|sl)$/.test(words[i + 1] ?? '')) break;
  }
  const tail = ` ${words.slice(i).join(' ')} `.replace(/ [.!](?= )/g, ''),
    ends = ENDS.exec(tail.trim() ? tail : '  ');
  if (got.length < 2 || got.some((x) => !x.m || !x.n) || (tail.trim() && !ends)) return text;
  if (got.some((x, k) => got.some((y, j) => j < k && same(x.m!, y.m!)))) return text;
  const money = got.map((x) => figures[Number(x.n!.slice(1))]!);
  // "1 btc and 2 eth" are so many of them.
  if (money.some((f, k) => f.or.length > 1 || f.v <= ZERO || (got[k]!.n![0] === 'N' && f.v < 20n * ONE))) return text;
  // "20 sol and 50 hype" may be so many of them, unless one of them is more than there is.
  const counts = got.flatMap((x, k) => (x.front && x.n!.startsWith('N') ? [(worth(x.m!, money[k]!.v) ?? ZERO) > own] : []));
  if (counts.length && !counts.includes(true)) return text;
  const said =
      tail.match(
        / (?:(?:stops?|stopps?|sls?|targets?|ziele?|tps?)(?: (?:at|of|bei|von|auf|to))* [CR]\d+|[CR]\d+ (?:stops?|stopps?|sls?|targets?|ziele?|tps?)|X\d+)(?= )/g,
      ) ?? [],
    all = said.map((x) => {
      const fig = /[CRX]\d+/.exec(x)![0];
      return fig[0] === 'X' ? ` ${fig}` : ` ${/ (?:s)/.test(x.replace(fig, '').replace(/ +/g, ' ')) ? 'stop' : 'target'} ${fig}`;
    });
  return ` ${got.map((x) => `${side} ${x.m!} for D${figures.push({ ...figures[Number(x.n!.slice(1))]!, is: 'D' }) - 1}${all.join('')}`).join(' and ')} `;
}

export function inSteps(s: Mine, text: string, figures: Figure[], coins: readonly Coin[], mark: (id: MarketId) => Amount | null): string {
  const base = (m: string): string | undefined => coins[Number(m.slice(1))]?.ms[0]?.base,
    first = stages(s, text, figures, coins, mark);
  return first !== text
    ? first
    : pairs(
        text,
        figures,
        (a, b) => base(a) === base(b),
        (m, v) => {
          const k = coins[Number(m.slice(1))]?.ms[0],
            at = k && mark(k.id);
          return at ? mul(v, at) / (/^k[A-Z]/.test(k.base) ? 1000n : 1n) : null;
        },
        s.money?.equity ?? 10_000n * ONE,
      );
}
