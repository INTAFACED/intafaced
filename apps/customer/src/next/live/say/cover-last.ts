/**
 * The last look at an order before it may stand, whoever read it. It knows nothing of the sentence as a whole, only a few things that make an order wrong
 * however it came about: the same thing twice, money that goes the other way, "the rest" of what was closed before, and a word for one trade where two fit.
 */
import type { Market, Said } from '../../plug';
import type { Heard, Want } from '../../plug/heard';
import { div, mul, ONE, parse, text, ZERO, type Amount, type Look, type Mine } from './seen';

const w = (body: string): RegExp => new RegExp(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  CENT = ONE / 100n;
const cents = (a: Amount): string => text(a - (a % CENT));
const baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');
const OUT = w(
    'freigeb\\p{L}*|freimach\\p{L}*|frei|zurück|zurückhol\\p{L}*|back|return|release|withdraw|take|pull|claw|free up|raus\\p{L}*|heraus\\p{L}*|abzieh\\p{L}*|entnehm\\p{L}*|entnahme|schlanker|slimmer|weniger|less|lower|reduce|reduzier\\p{L}*|verringer\\p{L}*|senk\\p{L}*|remove|out of|aus|minus|hol|nimm|kleiner|smaller',
  ),
  LESS = /(?:margin|einsatz|sicherheit|collateral)\p{L}* ?:? ?[-–−] ?\$?\d/iu,
  IN = w(
    'add|onto|into|drauf\\p{L}*|nachleg\\p{L}*|nachschie(?:ß|ss)\\p{L}*|schie(?:ß|ss)|nach|erhöh\\p{L}*|increase|raise|more|mehr|zusätzlich\\p{L}*|extra|another|top|toss|throw|stick|chuck|put|pack\\p{L}*|leg\\p{L}*|hinterleg\\p{L}*|einzahl\\p{L}*|behind|under|unter|hinter|dazu\\p{L}*|rein|give|gib|slam|shove|bolster|buffer|cushion|stütz\\p{L}*|needs?|braucht',
  ),
  ONE_OF_THEM = w(
    '(?:mein(?:en|em)?|my|the|den|dem|der|that|diesen) (?:\\p{L}+ )?(?:rot|grün|losing|winning|red|green|verlust|gewinn|bleeding|schlecht)\\p{L}* ?(?:short|long|trade|position|bet|one)',
  );

export function settled(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  heard: Heard,
  strict: (line: string) => Said,
): Heard {
  if (!heard.wants.length || heard.wants.some((k) => k.is === 'ask')) return heard;
  const ask = (words: string, next: readonly string[] = []): Heard => ({ wants: [{ is: 'ask', words, next }], sure: 2 }),
    order = (line: string): Want => ({ is: 'order', line, said: strict(line) });
  // The same thing said twice is wanted once.
  let wants: readonly Want[] = heard.wants.filter(
      (k, i, of) => k.is === 'ask' || of.findIndex((y) => y.is !== 'ask' && y.line === k.line) === i,
    ),
    changed = wants.length !== heard.wants.length;
  const lines = (): string[] => wants.flatMap((k) => (k.is === 'ask' ? [] : [k.line]));

  // "Cover all": what was sold short is bought back, and nothing else.
  if (
    /^\W*(?:please |bitte )?(?:cover|deck\p{L}* .*ein|eindecken)(?: (?:all|them all|everything|alle\p{L}*|my shorts))?\W*$/iu.test(
      sentence,
    ) &&
    lines().join() === 'close everything'
  ) {
    wants = [order('close all shorts')];
    changed = true;
  }
  // "Take half off now and close the rest at 1,460": the rest of all of it, and not all of it once more.
  if (w('rest|remaining|remainder|other half|andere hälfte|restlich\\p{L}*|übrig\\p{L}*').test(sentence)) {
    const part = lines().flatMap((l) => {
      const m = /^close ([\d.]+)% (\S+)$/.exec(l);
      return m ? [{ share: parse(m[1]!), id: m[2]! }] : [];
    });
    if (part.length === 1)
      wants = wants.map((k) => {
        const at = k.is === 'order' ? /^close (\S+)( at [\d.]+)$/.exec(k.line) : null;
        if (!at || at[1] !== part[0]!.id) return k;
        changed = true;
        return order(`close ${text(100n * ONE - part[0]!.share)}% ${at[1]}${at[2]!}`);
      });
  }
  // Money behind a trade: which way it goes.
  for (const k of wants) {
    const m = k.is === 'order' ? /^(add|remove) \$([\d.]+) margin (?:to|from) (\S+)$/.exec(k.line) : null;
    if (!m) continue;
    const id = m[3]!,
      v = parse(m[2]!),
      off = OUT.test(sentence) || LESS.test(sentence),
      on = IN.test(sentence),
      both = [`add $${m[2]!} margin to ${id}`, `remove $${m[2]!} margin from ${id}`];
    if (off && on && !heard.every) return ask('Put it in, or take it out?', both);
    const way = off === on ? m[1]! : off ? 'remove' : 'add',
      pos = s.pos.find((p) => p.market === id),
      mark = look.mark(id),
      free = s.money?.cash ?? null,
      inside =
        !pos || mark === null || pos.lev <= ZERO
          ? null
          : (pos.iso ?? div(mul(pos.size, mark), pos.lev)) + (pos.profit !== undefined && pos.profit > ZERO ? pos.profit : ZERO);
    if (way === 'add' && free !== null && v > free)
      return ask(`That is more than the $${cents(free)} that is free. How much margin should go in?`);
    if (way === 'remove' && inside !== null && v >= inside)
      return ask(`Only about $${cents(inside)} is in it. How much margin should come out?`);
    if (way !== m[1]) {
      wants = wants.map((y) => (y === k ? order(both[way === 'add' ? 0 : 1]!) : y));
      changed = true;
    }
  }
  for (const k of wants) {
    // "Twenty times is too much for me": what it has already is no wish.
    const lev = k.is === 'order' ? /^(\S+) ([\d.]+)x$/.exec(k.line) : null,
      pos = lev && s.pos.find((p) => p.market === lev[1]);
    if (pos && pos.lev === parse(lev[2]!)) return ask(`${baseOf(pos.market)} runs at ${text(pos.lev)}× already. Which leverage?`);
    // "Half of the Hype" is a part of theirs, and no half a coin to buy.
    if (
      k.is === 'order' &&
      /^(?:long|short|buy) exactly 0\.5 /.test(k.line) &&
      w('(?:die )?h(?:ä|ae)lfte|half (?:of )?(?:the|my)').test(sentence)
    )
      return ask('Half of what you have there? Close it, or something else?');
    // A coin is bought with what is there.
    const buys = k.is === 'order' ? /^buy (\S+) \$([\d.]+)(?: |$)/.exec(k.line) : null,
      m = buys && look.market(buys[1]!),
      free = m && s.money ? s.money.free(m, null, 'long') : null;
    if (buys && free !== null && wants.length === 1 && parse(buys[2]!) > free)
      return ask(`That is about $${cents(parse(buys[2]!))}, more than the $${cents(free)} that is free. How much?`);
  }
  const shuts = lines().filter((l) => /^close (?:\S+% )?\S+$/.test(l) && !/^close (?:all|everything)/.test(l));
  if (shuts.length > 1 && ONE_OF_THEM.test(sentence)) {
    const named = shuts.filter((l) => new RegExp(`(?<!\\p{L})${baseOf(l.split(' ').at(-1)!)}(?!\\p{L})`, 'iu').test(sentence));
    if (!named.length) return ask('Which one?', shuts.slice(0, 4));
  }
  // "Sell half of it", by somebody who has both the coins and a trade in them.
  const only = lines().length === 1 ? /^close ((?:exactly )?\S+% |exactly \S+ |\$\S+ )?(\S+)-PERP$/.exec(lines()[0]!) : null;
  if (
    only &&
    s.coins.some((c) => c.market === `${only[2]!}-USDC`) &&
    w('sell|sell off|flog|verkauf\\p{L}*').test(sentence) &&
    !w('trades?|positions?|posi|long|short|bet|wette|leveraged?|hebel\\p{L}*|gehebelt\\p{L}*|futures?|perps?|deal').test(sentence)
  )
    return ask(
      `Your ${only[2]!} coins or the ${only[2]!} trade?`,
      ['USDC', 'PERP'].map((q) => `close ${only[1] ?? ''}${only[2]!}-${q}`),
    );
  // "Ether 20, no, 25": so many of it, or dollars? Only the reader that knows every word asks that itself.
  const many = !heard.every && lines().length === 1 ? /^(?:long|short|buy) exactly (\d+) (\S+)/.exec(lines()[0]!) : null,
    mark = many ? look.mark(all.find((m) => m.id.toLowerCase() === many[2]!.toLowerCase())?.id ?? '') : null;
  if (
    many &&
    mark !== null &&
    Number(many[1]) >= 20 &&
    Number(many[1]) % 5 === 0 &&
    s.money?.cash != null &&
    mul(parse(many[1]!), mark) > s.money.cash
  )
    return ask(`${many[1]!} ${baseOf(many[2]!)}, or $${many[1]!} of it?`);
  return changed ? { ...heard, wants } : heard;
}
