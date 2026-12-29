/**
 * The same plain answers for questions that are put in other ways: "what's left after all this, cash wise", "Hab ich eigentlich auch Ether in echt?",
 * "would my cash stretch to a share of Apple". `facts.ts` reads first and answers what it knows to the word. Here a question about one market gets all that
 * the account knows of it, so the figure that was asked for is in it. What asks for advice, a reason, a time or what might come gets nothing from here.
 */
import type { Market } from '../../plug';
import { asPlain } from '../../base/command/shared-words';
import { wordsIn } from './cover';
import { baseOf, cash, count, ENGLISH, factOf, figure, GERMAN, listed, marketFor, owned, past, price, statusOf, together, topOf, trade, w, waiting, type Fact, type Seen, RUNNING_COST } from './facts'; // prettier-ignore
import { div, mul, ONE, parse, ZERO, type Look, type Mine } from './seen';
import { take } from './talk-words';

/** It has the shape of a question, or asks to be told. */
const ASKS =
    /^\W*(?:(?:hey|hi|so|and|und|ok|okay|also|sag mal|say|just|btw|mal ehrlich|remind me|kindly|bitte|please|quick question|kurze frage)[,: ]+)*(?:how(?:'s|'re|s)?|what(?:'s|'ve|'re|ve|s)?|give me the (?:list|figure|total|number)|(?:kannst du|können sie|könntest du) mir (?:bitte |mal |kurz )*(?:mein|sagen|zeigen)|wat|bis wohin|which|whichever|where(?:'s|s)?|who|when|did|do|does|am|is|are|have|has|was|were|can i|could i|would|wie\p{L}*|was|wo|welche\p{L}*|wann|hab(?:e)? ich|hat|bin ich|ist|sind|steht|stehen|liegt|liegen|laufen|kann ich|könnte ich|kann man|reicht|reichen|langt|darf ich|gibt es|gibt's|läuft|laufen|kostet|any|anything|sum up|give me (?:a|the) (?:summary|rundown|overview)|current|tell me|show (?:me|mir)|count(?: up)?|zähl\p{L}*|list|state|net|remind|sag mir|nenn\p{L}*|zeig\p{L}*|verrat\p{L}*|über den stand|mein(?:e|en)? (?:stand|kontostand|guthaben))(?!\p{L})/iu,
  /** Said first, what it is about, and then the question. */
  LATER =
    /(?:[,.;:–—-]|(?<!\p{L})(?:mir|me)) (?:doch )?(?:bitte )?(?:how much|how many|how is|how are|what is|what's|wie viel\p{L}*|wieviel|wie hoch|wie steht|was ist|was sind|was ist|the value of|the price of|den preis|den stand|den wert|welche\p{L}*)(?!\p{L})/iu,
  /** A reason, advice, what might come, how something works, or a sum somebody else makes. */
  NOT_HERE = w(
    'should|shall|soll(?:te|ten)?|why|how come|warum|wieso|weshalb|when (?:does|do|will|is)|wann|opens|öffne\\w*|öffnet|macht auf|schließt|think|reckon|meinst|glaubst|findest|opinion|meinung|recommend\\w*|empfiehl\\w*|empfehl\\w*|rat|advice|tipp?s?|tomorrow|morgen|next week|nächste\\w*|will|wird|werden|if|wenn|falls|happens?|passiert|risk\\w*|risik\\w*|liquidat\\w*|liquidier\\w*|liq|dividend\\w*|better|besser|compar\\w*|vergleich\\w*|mean|means|bedeutet|heißt|how do i|how can i|how to|wie (?:kann|mache?|geht|funktionier\\w*)|works?|fees?|gebühr\\w*|commissions?|funding|tax\\w*|steuer\\w*|average|durchschnitt\\w*|chart|news|nachrichten|month\\w*|monat\\w*|years?|jahr\\w*|weather|wetter|hours?|stunden?|24h|highest price|höchstkurs|all[- ]time|ever|jemals|euros?|eur|pounds?|pfund|francs?|franken|chf|gbp|quid|€|£|and (?:then )?(?:buy|sell|close)|und dann|moved?|bewegt|changed?|percent|prozent|%|percentage|bank|card|karte|bills?|rechnung\\w*|transfer\\w*|überweis\\w*|deposit\\w*|einzahl\\w*|withdraw\\w*|auszahl\\w*|same as|wie gestern|instead|stattdessen',
  ),
  /** Somebody is asked to do something. */
  DEED =
    /(?<!\p{L})(?:(?:can|could|would|will|might) (?:you|u|we)|(?:kannst|könn(?:en|ten|test)|würde(?:st|n)|magst) (?:du|sie|wir)|let's|please (?!tell|show|state)|bitte (?!sag|zeig|nenn)|(?<!how much |how many |what )(?:can|could|may|might) i (?:please )?(?:have|take)(?! (?:a|an|the) (?:quote|look|price|summary))|(?<!\p{L})(?:ditch|dump|bin (?:it|the|my)|flutter|gets? the boot|shot of|rid of|do nothing|just looking|get me that|get out|löschen|verkaufen|kaufen möchte|schließen|dichtmachen|glattmachen|glattstellen|zumachen|do \$|take (?:half|some|it|all)|out of (?:that|my|the)|get (?:like )?(?:\$|ten|a hundred)))(?!\p{L})(?! (?:please |bitte |mir |quickly |kurz |mal |mein\p{L}* |ganzes |gesamtes |konto |my |the |whole |account )*(?:zusammenfassen|summar\p{L}*|sum|tell|show|remind|say|sagen|zeigen|verraten|nennen))/iu;
const lower = (s: string): string => s.toLowerCase().replace(/[’‘`´]/g, "'");

export function wideFact(s: Mine, look: Look, all: readonly Market[], sentence: string): Fact | null {
  if (RUNNING_COST.test(sentence)) return null;
  const low = lower(sentence).trim();
  if (
    sentence.length > 160 ||
    !(ASKS.test(low) || LATER.test(low) || (/\?\s*$/.test(low) && /(?<!\p{L})(?:mein\p{L}*|my|i|ich|frei|free)(?!\p{L})/iu.test(low)))
  )
    return null;
  // "Which of mine has a take profit on it": what is a target everywhere else.
  if (/(?<!\p{L})take[- ]profits?(?!\p{L})/iu.test(low)) return factOf(s, look, all, sentence.replace(/take[- ]profits?/giu, 'target'));
  const t = asPlain(sentence)
    .replace(/(?<!\p{L})if i (?:closed|sold|got out|cashed out)(?: (?:it|them|all|everything|of|now|right|today))*/gu, 'the result')
    .replace(/(?<!\p{L})(did (?:i|the|my)\b.*?) ever /gu, '$1 ')
    .replace(/(?<!\p{L})bis wohin soll\w*/gu, 'ziel')
    .replace(/(?<!\p{L})(?:bevor|before) .*/gu, '')
    .replace(/(?<!\p{L})(?:i|ich) (?:mean|meine)(?!\p{L})/gu, '');
  // "When will my SOL coins be sold": the order that waits for it.
  if (
    /^\W*(?:wann|when) .*(?<!\p{L})(?:verkauft|gekauft|sold|bought|filled|ausgeführt)\W*$/iu.test(low) &&
    !s.ordersUnread &&
    !DEED.test(low)
  ) {
    const y: Seen = { s, look, all, de: count(GERMAN, t) > count(ENGLISH, t), now: s.now ?? Date.now() },
      of1 = take(sentence, all).coins.flatMap((c) => marketFor(y, c) ?? []);
    if (of1.length === 1 && s.orders.some((o) => o.price && baseOf(o.market) === of1[0]!.base))
      return { words: waiting(y, of1, true), own: true };
  }
  if (NOT_HERE.test(t) || DEED.test(low) || s.unread || s.coinsUnread) return null;
  const x: Seen = { s, look, all, de: count(GERMAN, t) > count(ENGLISH, t), now: s.now ?? Date.now() },
    { coins, unlisted } = take(sentence.replace(/\bStrategy\b(?! MSTR)/g, 'MSTR'), all);
  if (unlisted.length) return null;
  const of = coins.map((c) => marketFor(x, c)),
    named = [...new Map(of.flatMap((m) => (m ? [[m.base, m] as const] : []))).values()];
  if (of.some((m) => !m) || named.length > 2) return null;
  const has = (body: string): boolean => w(body).test(t),
    own = (...words: (string | null)[]): Fact | null => {
      const said = words.filter((one): one is string => !!one);
      return said.length ? { words: said.join(' '), own: true } : null;
    },
    de = x.de,
    one = named.length === 1 ? named[0]! : null,
    held = one ? (s.pos.find((p) => baseOf(p.market) === one.base) ?? null) : null,
    coin = one ? (s.coins.find((c) => baseOf(c.market) === one.base) ?? null) : null,
    mark = one ? look.mark(one.id) : null,
    free = s.money?.cash ?? null,
    freeSays =
      free === null ? null : de ? `Du hast ${cash(x, free)} frei für neue Trades.` : `You have ${cash(x, free)} free for new trades.`;

  // "Would my cash stretch to a share of Apple", "is $3,000 available", "how much bitcoin does a thousand dollars fetch".
  const words = wordsIn(sentence, all),
    figs = Array.isArray(words) ? words.flatMap((y) => (y.fig ? [y.fig] : [])) : [],
    fig = figs.length === 1 ? figs[0]! : null,
    dollars = fig?.is === 'D' ? fig.v : fig?.is === 'N' && !one && fig.v >= 10n * ONE ? fig.v : null,
    afford = has("(?:can|could|would|does|do|is|have|will) (?:\\S+ ){0,4}(?:afford|available|enough|stretch|cover|reach|go into|put)|can i (?:\\S+ ){0,3}(?:buy|put|get|afford)|reich(?:t|en)|leisten|genug|kann ich (?:mir )?(?:\\S+ ){0,6}(?:kaufen|stecken|investieren|leisten|anlegen|holen|kriegen|bekommen)|langt|luft"), // prettier-ignore
    fetches = has("(?:does|do|would|will|gets?|could|can) (?:\\S+ ){0,6}(?:fetch|get|buy|buys)|get me|gets me|bekomm\\w*|bekäme|krieg\\w*|kauf(?:t|en) mir|how much \\S+ (?:for|can)"); // prettier-ignore
  if (one && mark && dollars !== null && fetches && has('how much|how many|wie ?viel\\w*|what'))
    return {
      words: de
        ? `Für ${cash(x, dollars)} gibt es etwa ${figure(x, div(dollars, mark), mark > 100n * ONE ? 4 : 2)} ${one.base}, ohne Hebel und vor Gebühren. ${one.base} steht bei ${price(x, mark)}.`
        : `${cash(x, dollars)} gets about ${figure(x, div(dollars, mark), mark > 100n * ONE ? 4 : 2)} ${one.base}, without leverage and before fees. ${one.base} is at ${price(x, mark)}.`,
      own: false,
    };
  // "What would half a BNB cost."
  const many = has('half an?|half|halbe\\w*|halb') ? ONE / 2n : fig?.is === 'N' ? fig.v : null;
  if (
    one &&
    mark &&
    many !== null &&
    dollars === null &&
    figs.length < 2 &&
    has('cost|costs|kostet|kosten|set me back|worth|wert') &&
    !has("my|mein\\w*|i've|coins i")
  )
    return {
      words: de
        ? `${figure(x, many)} ${one.base} kosten etwa ${cash(x, mul(many, mark))}, vor Gebühren. ${one.base} steht bei ${price(x, mark)}.`
        : `${figure(x, many)} ${one.base} costs about ${cash(x, mul(many, mark))}, before fees. ${one.base} is at ${price(x, mark)}.`,
      own: false,
    };
  // "How many AVAX coins could my free money buy today?"
  if (
    one &&
    mark &&
    free !== null &&
    !figs.length &&
    has('how many|how much|wie ?viele?') &&
    has('free|frei\\w*|spare|cash|money|geld|guthaben|left') &&
    has('buy|get|kaufen|bekomm\\w*|reicht|afford|leisten')
  ) {
    const n = figure(x, div(free, mark), 2);
    return own(
      freeSays,
      de
        ? `Das reicht für etwa ${n} ${one.base} bei ${price(x, mark)}, ohne Hebel und vor Gebühren.`
        : `That buys about ${n} ${one.base} at ${price(x, mark)}, without leverage and before fees.`,
    );
  }
  if (afford && free !== null && (dollars !== null || (one && mark))) {
    const units = fig?.is === 'N' ? fig.v : fig === null ? ONE : null,
      asks = dollars ?? (units !== null && mark ? mul(units, mark) : null);
    if (asks !== null && figs.length < 2) {
      const what =
          dollars !== null || !one
            ? cash(x, asks)
            : `${figure(x, units!)} ${one.base} ${de ? 'kostet etwa' : 'costs about'} ${cash(x, asks)}`,
        ok = asks <= free;
      return own(
        de
          ? `${ok ? 'Ja' : 'Nein'}: ${dollars !== null ? `${what} ${ok ? 'geht' : 'ist zu viel'}` : what}, und ${cash(x, free)} sind frei${ok ? '' : ', ohne Hebel reicht das nicht'}.`
          : `${ok ? 'Yes' : 'No'}: ${dollars !== null ? `${what} ${ok ? 'is there' : 'is too much'}` : what}, and ${cash(x, free)} is free${ok ? '' : ', which isn’t enough without leverage'}.`,
      );
    }
  }
  // "Can I own ether outright?"
  if (
    one &&
    has('(?:can|could|kann|könnte) (?:i|ich|man|you) (?:\\S+ ){0,7}(?:own|hold|besitzen|haben|halten|coins?|coin|outright)') &&
    !fig
  ) {
    const spot = all.some((m) => m.base === one.base && m.kind === 'spot');
    return {
      words: spot
        ? de
          ? `Ja, ${one.base} gibt es hier auch als Coin zum Kaufen und Halten, ohne Hebel.`
          : `Yes, ${one.base} can be bought and held here as the coin itself, without leverage.`
        : de
          ? `Nein, ${one.base} gibt es hier nur als Trade, nicht zum Besitzen.`
          : `No, ${one.base} can only be traded here, not owned.`,
      own: false,
    };
  }
  // All of it: what the account for trades stands at, what is free of it, and the coins beside it.
  if (
    !one &&
    !named.length &&
    s.money &&
    has(
      'whole account|entire account|ganze?s? konto|gesamte?s? (?:konto|guthaben|geld|vermögen)|overall balance|total balance|account worth|konto wert|(?:whole|entire) portfolio|account (?:altogether|in total|overall)|in the account|auf dem konto|in my account|everything i have|alles zusammen|alles in allem|all in all|(?:ganzes|whole|entire|my) (?:konto|account)(?: \\S+){0,2} (?:zusammen\\w*|summar\\w*)|money wise|net worth|kontostand|(?:how much|what) (?:\\S+ ){0,5}(?:money|account|balance)|wie viel geld|balance|guthaben',
    ) &&
    (has('including|includes?|inklusive|incl|samt|mitsamt') || !has('trades?|positions?|positionen')) &&
    !has('left|übrig|spare|spend|ausgeben|frei\\w*|free|available|verfügbar\\w*|zur verfügung|noch|still')
  )
    return own(
      `${de ? 'Dein Konto für Trades steht insgesamt bei' : 'Your trading account stands at'} ${cash(x, s.money.equity)}${de ? '' : ' in all'}. ${freeSays!}`,
      s.pos.length ? together(x, s.pos, 'all') : null,
      s.coins.length ? owned(x, []) : null,
    );
  // How much of their own money is in the trades.
  if (
    !one &&
    s.pos.length > 0 &&
    has('margin|marge|collateral|sicherheit') &&
    has('used?|using|in use|tied|locked|gebunden\\w*|benutzt|genutzt|drin|total|insgesamt|altogether|verwendet|belegt|steckt|stecken') &&
    !has('free|frei\\w*|left|übrig|available|verfügbar\\w*')
  ) {
    const each = s.pos.map((p) => {
      const now = look.mark(p.market);
      return p.iso ?? (now === null || p.lev <= ZERO ? null : div(mul(p.size, now), p.lev));
    });
    if (each.every((v): v is bigint => v !== null)) {
      const all1 = each.reduce((a, b) => a + b, ZERO);
      return own(
        de
          ? `In ${s.pos.length === 1 ? 'deinem offenen Trade' : `deinen ${s.pos.length} offenen Trades`} stecken ${cash(x, all1)} Margin.`
          : `Your ${s.pos.length === 1 ? 'open trade uses' : `${s.pos.length} open trades use`} ${cash(x, all1)} of margin.`,
        freeSays,
      );
    }
  }
  // "How much is my whole account worth, and how much of it is free?"
  if (
    !one &&
    s.money &&
    has('(?:whole|entire|full|total) (?:account|balance|portfolio)|(?:ganzes|gesamtes) konto|account|konto') &&
    has('worth|wert|total|insgesamt|in all|altogether') &&
    has('free|frei\\w*|spend|ausgeben|available|verfügbar\\w*') &&
    !has('trades?|positions?|positionen')
  )
    return own(
      `${freeSays ?? ''} ${de ? 'Dein Konto für Trades steht insgesamt bei' : 'Your trading account stands at'} ${cash(x, s.money.equity)}${de ? '' : ' in all'}.`.trim(),
      s.coins.length ? owned(x, []) : null,
    );
  // What is waiting, and whether it still is.
  const mine = s.orders.filter((o) => o.price && (!one || baseOf(o.market) === one.base));
  if (
    !s.ordersUnread &&
    (has(
      'orders?|order|auftrag|auftr[aä]ge|aufträge|bestellung(?:en)?|bids?|queue|pending|waiting|wartet|wartend\\w*|(?:waiting |still )?to fill|kaufauftrag|verkaufsauftrag|limits?',
    ) ||
      (mine.length > 0 &&
        has(
          'go through|gone through|went through|filled|durchgegangen|ausgeführt|set as the price|still (?:on|there|open)|noch drin|price for',
        )))
  ) {
    const cost = mine.length === 1 && mine[0]!.size ? mul(parse(mine[0]!.size!), parse(mine[0]!.price!)) : null;
    return own(waiting(x, named, false), cost !== null ? (de ? `Zusammen ${cash(x, cost)}.` : `${cash(x, cost)} in all.`) : null);
  }
  // A trade that ended.
  const ended = one ? (s.trades ?? []).filter((p) => baseOf(p.market) === one.base) : [],
    side = has('long') ? 1 : has('short') ? -1 : 0,
    was = has(
      'did|made|lost|ended?|closed|last|went|abgeworfen|gebracht|verloren|gewonnen|gemacht|geendet|beendet\\w*|geschlossen\\w*|ausgegangen|gelaufen|am ende|hat|week|woche|yesterday|gestern|ago|vor|the other day|neulich',
    );
  // The stop and the target of theirs: of one market, or all of them.
  if (
    has('stops?|stopp?s?|targets?|ziele?|triggers?|triggered|(?:soll|sollen) (?:\\S+ ){0,4}(?:laufen|steigen|fallen)|verkauft wird') &&
    s.pos.length
  ) {
    if (held) return own(statusOf(x, held));
    if (
      !named.length &&
      has('stops?|stopps?') &&
      has('all|alle\\w*|where|wo|which|welche\\w*|current|list|show|zeig\\w*') &&
      !has('no|without|ohne|kein\\w*')
    ) {
      const [has1, bare] = [s.pos.filter((p) => p.stop), s.pos.filter((p) => !p.stop)];
      return own(
        has1.length ? `${de ? 'Deine Stopps' : 'Your stops'}: ${listed(x, has1.map((p) => `${trade(x, p)} ${de ? 'bei' : 'at'} ${price(x, p.stop!.price)}`))}.` : null, // prettier-ignore
        bare.length ? `${de ? 'Ohne Stopp' : 'Without a stop'}: ${listed(x, bare.map((p) => trade(x, p)))}.` : null, // prettier-ignore
        has('targets?|ziele?') && s.pos.some((p) => p.target) ? `${de ? 'Ziele' : 'Targets'}: ${listed(x, s.pos.filter((p) => p.target).map((p) => `${trade(x, p)} ${de ? 'bei' : 'at'} ${price(x, p.target!.price)}`))}.` : null, // prettier-ignore
      );
    }
  }
  if (one && was && ended.length && (!held || (side !== 0 && held.dir !== side && ended.some((p) => p.dir === side)))) {
    const only = side && ended.some((p) => p.dir === side) ? { ...x, s: { ...s, trades: ended.filter((p) => p.dir === side) } } : x;
    return own(past(only, named, t));
  }
  if (
    !one &&
    !named.length &&
    has('ended|closed|beendet\\w*|geschlossen\\w*|abgeschlossen\\w*|history') &&
    has('trades?|positions?|positionen|anything|any|irgend\\w*')
  )
    return own(past(x, [], t));
  if (named.length === 2) return null;
  // Which of theirs.
  const group = has('stocks?|shares|equit(?:y|ies)|aktien?|aktientrades?') ? 'stock' : has('crypto|krypto\\w*') ? 'crypto' : null,
    sides =
      has('shorts?|short side|short-seite') !== has('longs?|long side|long-seite') ? (has('longs?|long side|long-seite') ? 1 : -1) : 0,
    lose = has('losers?|losing|verlierer|red|rot\\w*|minus|down|under ?water|hurting|behind|zurück|worst|damage|schlecht\\w*|bleeding'),
    win = has('winners?|winning|gewinner|green|grün\\w*|ahead|vorne|best|up');
  if (one) {
    const asksMine = has(
      "my|mine|mein\\w*|i|i'm|i've|we|ich|mir|me|exposure|entry|einstieg|doing|trade|position|long|short|coins?|münzen?|holding|tie|tied|margin",
    );
    if (asksMine && (held || coin))
      return own(
        held && !(has('coins?|münzen?|wallet|in echt') && coin && side === 0) ? statusOf(x, held) : null,
        side === 0 && (coin || has('coins?|münzen?|wallet|in echt|own|outright|spot')) ? owned(x, named) : null,
      );
    if (asksMine && has('have|hold|own|hab|habe|besitze|halte|got'))
      return own(
        de
          ? `Du hast weder ${one.base} Coins noch einen offenen Trade darin.`
          : `You have neither ${one.base} coins nor an open trade in it.`,
      );
    if (
      mark &&
      has(
        'price|preis|kurs|cost|costs|kostet|set me back|quote|level|stand|auskunft|at|trading|steht|liegt|notiert|value|wert|worth|bei|going for|doing|macht|was ist mit',
      )
    )
      return { words: `${one.base} ${de ? 'steht bei' : 'is at'} ${price(x, mark)}.`, own: false };
    return null;
  }
  const chosen = s.pos.filter((p) => (!group || look.market(p.market)?.group === group) && (!sides || p.dir === sides));
  if (has('how many|wie viele') && has('trades?|positions?|positionen') && s.pos.length)
    return own(
      together(x, chosen, 'all'),
      chosen.length ? null : de ? 'So einen Trade hast du nicht offen.' : 'You have no open trade like that.',
    );
  // Money that is free.
  if (
    has(
      "free|frei\\w*|spare|spare cash|available|verfügbar\\w*|leftover|left over|left|übrig|cash|spielgeld|hohen kante|liquid|flüssig|uninvested|not invested|not in anything|zur verfügung|ausgeben|throw at|nicht investiert|nicht angelegt|unused|idle|still use|still (?:spend|throw|put)|isn't in anything|dry powder|buying power|kaufkraft",
    ) &&
    !has('trades?|positions?|positionen|stops?|coins?|münzen')
  )
    return own(
      has('total|overall|insgesamt|gesamt\\w*|all in all|in all') && s.money
        ? `${freeSays ?? ''} ${de ? 'Dein Konto für Trades steht insgesamt bei' : 'Your trading account stands at'} ${cash(x, s.money.equity)}.`
        : freeSays,
    );
  if (!s.pos.length) return null;
  // "How much margin does the index trade tie up": the one of theirs that it can be.
  const kind = has('index|indices|indizes') ? 'index' : null,
    those = kind ? s.pos.filter((p) => /^(?:SP500|XYZ100|SPX|NDX|JP225|KR200|DXY)$/.test(baseOf(p.market))) : [];
  if (kind) return those.length === 1 ? own(statusOf(x, those[0]!)) : null;
  const about = has(
      'win|lose|gewinne|verliere|doing|looking|look|läuft|laufen|laufend\\w*|stehen|steht|stand|steh\\w*|aussehen|sieht|making|make|making me|made|result|ergebnis|unrealis\\w*|unrealiz\\w*|pnl|p&l|profit\\w*|gewinn\\w*|verlust\\w*|total|together|zusammen|insgesamt|overall|open|offen\\w*|running|going|got going|got on|on the go|vorne|ahead|behind|zurück|up|down|plus|minus|walk away with|on top|trades?|positions?|positionen|posten|shorts?|longs?|short|long|holding|have i got|hab ich|habe ich',
    ),
    single = has('which|whichever|welche[rsnm]?|worst|best|biggest|größte\\w*|am weitesten|most|furthest|top'),
    unsafe = has('unprotected|ungeschützt\\w*|without a stop|no stop|ohne stopp?|naked|ungesichert\\w*');
  if (unsafe) {
    const bare = s.pos.filter((p) => !p.stop);
    return own(
      bare.length
        ? de
          ? `Ohne Stopp: ${listed(x, bare.map((p) => trade(x, p)))}.` // prettier-ignore
          : `Without a stop: ${listed(x, bare.map((p) => trade(x, p)))}.` // prettier-ignore
        : de
          ? 'Jeder deiner Trades hat einen Stopp.'
          : 'Each of your trades has a stop.',
    );
  }
  if (single && (lose || win) && !(lose && win)) {
    const p = topOf(chosen, (k) => k.profit, win);
    return p ? own(statusOf(x, p)) : null;
  }
  if (about || group || sides) {
    if (!chosen.length) return own(de ? 'So einen Trade hast du gerade nicht offen.' : 'You have no open trade like that right now.');
    const list =
      lose && !win && has('losers?|losing|verlierer|red|rot\\w*')
        ? chosen.filter((p) => (p.profit ?? ZERO) < ZERO)
        : win && !lose && has('winners?|winning|gewinner|green|grün\\w*')
          ? chosen.filter((p) => (p.profit ?? ZERO) > ZERO)
          : chosen;
    if (!list.length) return own(together(x, chosen, 'all'));
    if (list.length === 1)
      return own(
        statusOf(x, list[0]!),
        has("(?:have|'ve) i got|what'?ve i|what do i have|was hab\\w* ich") && s.coins.length ? owned(x, []) : null,
      );
    if (list.some((p) => p.profit === undefined)) return null;
    const overall =
      has('overall|insgesamt|money wise|alles in allem|in total|account|konto') &&
      s.money &&
      !group &&
      !sides &&
      list.length === s.pos.length;
    return own(
      list.length === s.pos.length
        ? together(x, list, 'all')
        : `${together(x, list, 'all')!
            .replace(/^Your (\d+) open trades/, `These $1 trades`)
            .replace(/^Deine (\d+) offenen Trades/, 'Diese $1 Trades')}`,
      overall
        ? `${freeSays ?? ''} ${de ? 'Dein Konto für Trades steht insgesamt bei' : 'Your trading account stands at'} ${cash(x, s.money!.equity)}.`.trim()
        : null,
      has("(?:have|'ve) i got|what'?ve i|what do i have|was hab\\w* ich|open right now|everything") && s.coins.length ? owned(x, []) : null,
    );
  }
  return null;
}
