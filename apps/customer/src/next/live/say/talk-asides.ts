/**
 * Words and figures that look like part of a trade and are none, or stand for something said a moment ago: the year in "bought it in 2021", "so I can stop
 * worrying", the second distance of "up five percent or down three", "swap those two amounts". Put right before any reader sees the sentence.
 */
import { patterned } from './patterns';
import { ONE } from './seen';
import type { Figure, Taken } from './talk-words';

/** What somebody would like to stop doing. */
const DOWNS =
    / (?:tank(?:s|ing)?|crash(?:es|ing|en|t)?|dump(?:s|ing)?|drop(?:s|ping)?|fall(?:s|ing|en)?|faellt|sink(?:s|ing|en|t)?|tumbl(?:e|es|ing)|abstuerz(?:en|t)|stuerzt|einbrechen|bricht ein|plunge|collapse|abschmieren|schmiert ab|geht runter|going down|go down|runtergehen|untergehen)(?= )/,
  UPS =
    / (?:rip(?:s|ping)?|moon(?:s|ing)?|pump(?:s|ing|en|t)?|rall(?:y|ies|ying)|fly|flies|flying|soar(?:s|ing)?|steig(?:en|t)|explodier(?:en|t)|durchstarten|abheben|geht hoch|going up|go up|hochgehen|take off|abgehen|geht ab|surge|jump)(?= )/;

const DOING =
  'check\\w*|worr\\w*|think\\w*|look\\w*|star\\w*|watch\\w*|refresh\\w*|stress\\w*|obsess\\w*|panick\\w*|car\\w*|cry\\w*|wonder\\w*|sweat\\w*|bleed\\w*|guess\\w*|count\\w*|doing|having|paying|being|talk\\w*|ask\\w*|dream\\w*|mess\\w*|fiddl\\w*|wast\\w*|hop\\w*|losing|feel\\w*|complain\\w*|listen\\w*|read\\w*|play\\w*|gambl\\w*|procrastinat\\w*|overthink\\w*|touch\\w*|chas\\w*';
const SWAPPED =
  /(?: ,)?(?: (?:and|und|no|nee|nein|noe|ne|wait|warte|ach|oh|uh|aeh|actually|sorry|quatsch|moment|halt|hang on|hold on|hmm|or|oder|rather|better|besser|lieber|bitte|please|do it|make it|make that|i mean|ich meine|mach|just|doch|genau|exactly|its))*(?: ,)?(?: (?:the other way (?:a)?round|other way (?:a)?round|andersrum|andersherum|umgekehrt|vice versa|(?:swap|switch|reverse|flip|tausch\w*|vertausch\w*) (?:those|these|them|the two|the amounts?|the numbers?|die beiden|die betraege|die summen|die zahlen|das|both)(?: (?:amounts?|numbers?|two|sums?|around|betraege|zahlen|summen|over))*))(?: (?:please|bitte|um|sorry|actually|mal|though))*(?: [.!?,])* *$/;

/** Which money was meant, said after the amount. */
const UNIT =
  /(?: (?:,|[.;]|and|und|sorry|no|nee|nein|aeh|uh|in|wait|actually|quatsch|i mean|ich meine|thats|das sind|also))*(?: (?:i mean|i meant|ich meine|ich meinte)(?: in)? (?:dollars?|bucks|usd)|(?: in)? (?:dollars?|bucks|usd) (?:mein ich|meine ich|meinte ich|i mean|i meant)|(?: in)? (?:dollars?|bucks|usd)(?=(?: ,)? (?:not|nicht|no|statt|instead of|M\d+) (?:coins?|stueck|euros?|units|pieces|shares|tokens|pounds|quid) ))(?:(?: ,)? (?:not|nicht|no|kein\w*|statt|instead of|M\d+) (?:coins?|stueck|euros?|units|pieces|shares|tokens|pounds|quid))?(?: [.!])* $/;

const WHAT = '(?:stops?|stopp?s?|stop loss|sl|targets?|ziele?|kursziele?|tp|take profit|takeprofit|leverage|hebel|margin|order|orders)',
  OWN = '(?:the|my|its|it|den|die|das|der|dem|mein\\w*|sein\\w*|this|that|other|andere\\w*|existing|open|current)',
  THERE =
    '(?: (?:bitte|please|alone|as is|as it is|as they are|as they were|where it is|where they are|in|on|in place|there|untouched|unchanged|drin|drinlassen|drinnen|drauf|stehen|stehenlassen|unveraendert|so|wie er ist|wie es ist|wie sie sind|wo er ist|wo es ist|da|dran|in ruhe|though|tho|mal|aber|trotzdem|genau|exactly|laufen|weiterlaufen|running|open|offen|run|be))*',
  ON = `(?: (?:on|of|for|from|bei|beim|von|vom|auf|in|fuer)(?: ${OWN})*(?: (?:M\\d+|one|ones|open one|rest|trade|position|longs?|shorts?))+)?`,
  /** "Don't touch the stop on the open one", "aber das Kursziel bitte drinlassen", "and leave my stop where it is": what stays as it is. */
  STAYS = patterned(
    `(?: ,)?(?: (?:and|und|but|aber|only|nur|just|bitte|please|also|dabei))*(?: (?:dont|do not|never) (?:touch|change|move|mess with)(?: ${OWN})*(?: M\\d+)? (${WHAT})${ON}| (?:leave|keep|lass|lasse|belass\\w*)(?: (?:bitte|mal|aber))*(?: ${OWN})+(?: M\\d+)? (${WHAT})${ON}${THERE}| (?:den|der|die|das|mein\\w*|the|my) (${WHAT})${ON}(?: (?:bitte|soll\\w*|aber|auch|so|noch))* (?:drinlassen|drin lassen|stehen lassen|stehenlassen|dranlassen|so lassen|lassen|bleibt|bleiben|nicht anfassen|nicht aendern|nicht anruehren|unveraendert lassen|stays?|can stay|should stay)${THERE})(?= (?:[,.!?]|$|and|und|because|weil))`,
  ),
  ALL_OF = / (?:all|everything|alle\w*|alles|both|beide\w*|each|jede\w*|every|rest|only|nur|just) /,
  LEVER = 'leverage|hebel';
/** "Fünfhundert in eth", said aloud, is money that goes in. Typed, "500 in eth" asks what it comes to. */
export const saidIn = (sentence: string, taken: Taken): Taken =>
  /\d/.test(sentence)
    ? taken
    : { ...taken, text: taken.text.replace(/^ ([ND]\d+(?: dollars?)?) in (M\d+)(?=(?: [.!])* $)/, ' put $1 in $2') };
/** The sentence without what stays as it is, where the rest says by itself what changes. */
function unkept(given: string): string {
  // "Bump the target to 55k, actually leave the target alone."
  let text = given.replace(
    patterned(
      `(?: ,)?(?: (?:and|und|then|dann))* (?:set|put|move|bump|raise|lower|bring|push|change|setz\\w*|zieh\\w*|schieb\\w*|leg\\w*|mach\\w*|nimm)(?: ${OWN})* (stop|stopp|target|ziel|tp|sl)(?: (?:up|down|hoch|runter|rauf|to|auf|at|bei|zu))* [NDC]\\d+(?: ,| \\.)?(?: (?:actually|no|nee|nein|wait|warte|ach|oh|doch|hmm|nah|sorry|aber|but|or|oder|ne|eigentlich|,))+ (?:leave|keep|lass|lasse|dont touch|forget|vergiss)(?: ${OWN})* \\1${THERE}(?= (?:[,.!?]|$|and|und))`,
    ),
    '',
  );
  const m = STAYS.exec(text);
  if (m && !ALL_OF.test(text.slice(0, m.index + 1))) {
    const kind = (w: string): string =>
        /^(?:sl|stop)/.test(w)
          ? 'stop'
          : /^(?:t|z|kurs)/.test(w)
            ? 'target'
            : patterned(`^(?:${LEVER})`).test(w)
              ? 'leverage'
              : w.slice(0, 5),
      left = `${text.slice(0, m.index)}${text.slice(m.index + m[0].length)}`,
      what = kind((m[1] ?? m[2] ?? m[3])!),
      others = [...left.matchAll(patterned(` (${WHAT})(?= )`, 'g'))].map((x) => kind(x[1]!));
    // The same thing said to change and to stay is not clear, unless it is another trade's.
    if ((!others.includes(what) || / M\d| ones? /.test(`${m[0]} `)) && / (?:M\d+|[ND]\d+) /.test(left) && ACTING.test(left)) text = left;
  }
  // "Alle longs dicht und lass den short weiterlaufen."
  text = text.replace(
    /( (?:all|alle|every|both|beide)(?: (?:of|my|the|mein\w*|die|den|open|offenen?))* (long|short)s?(?: [a-z]+){0,3})(?: ,)? (?:and|und|but|aber) (?:leave|keep|let|lass|lasse)(?: (?:the|my|den|die|mein\w*|bitte|aber))* (long|short)s?(?: (?:alone|open|running|run|on|laufen|weiterlaufen|weiter laufen|offen|stehen|in ruhe|as is|be))+(?=(?: [.!])* $)/,
    (hit, said: string, a: string, b: string) => (a !== b ? said : hit),
  );
  // "Halt den sol short, aber mach btc und eth zu", "close btc and eth but hold the sol short".
  const HOLDS =
      '(?:halt|halte|hold|hold on to|hang on to|keep|behalte?|lass|lasse|leave)(?: (?:the|my|den|die|das|dem|mein\\w*|bitte|erstmal|just|only|mal))* (M\\d+)(?: (?:long|short|trade|position|one|offen|open|laufen|running|run|alone|in ruhe|as it is|as is|drin|weiterlaufen|be|on|weiter|stehen))*',
    first = patterned(`^((?: (?:ok|okay|so|please|bitte|also|hey|,))*) ${HOLDS}(?: (?:,|[.;]|and|und|but|aber|nur|only|just))+(?= )`).exec(
      text,
    ),
    last = first
      ? null
      : patterned(
          `(?: (?:,|[.;]|and|und|but|aber|nur|only|just))+ ${HOLDS}(?=(?: (?:please|bitte|though|for now|erstmal))*(?: [.!])* $)`,
        ).exec(text),
    held = first ?? last;
  if (held) {
    const kept1 = (first ? held[2] : held[1])!,
      left = first ? `${held[1]!}${text.slice(held.index + held[0].length)}` : `${text.slice(0, held.index)} `;
    if (
      !left.includes(` ${kept1} `) &&
      / M\d+ /.test(left) &&
      ACTING.test(left) &&
      !/ (?:rest|else|andere\w*|others?|all|alles?|everything|everyone|uebrig\w*|both|beide\w*|it|ihn|remaining) /.test(left)
    )
      text = left;
  }
  // "Den Stopp bei 1500 raus, aber bitte nicht den bei bitcoin."
  return text.replace(
    /((?: (?:stop|stopp|target|ziel|tp|order|buy|bid))(?: \S+){0,2} [ND]\d+(?: [a-z]+){0,3})(?: ,)? (?:but|aber|and|und) (?:bitte |please )?(?:not|nicht) (?:the one |the |den |die |das |der |mein\w* )+(?:on|for|bei|beim|von|vom|auf|in) (?:the |my |dem |den |mein\w* )?M\d+(?= (?:[,.!?]|$))/,
    '$1',
  );
}
const ACTING =
  / (?:set|put|move|take|cut|close|sell|buy|long|short|cancel|remove|raise|lower|drop|bring|change|make|kill|delete|scrap|add|trim|reduce|setz\w*|zieh\w*|schieb\w*|nimm|mach\w*|schliess\w*|verkauf\w*|kauf\w*|loesch\w*|entfern\w*|heb\w*|senk\w*|aender\w*|leg\w*|pack\w*|raus|weg|runter|hoch|stornier\w*|off|out|zu|dicht) /;

export function plainer(given: Taken): Taken {
  const figures: Figure[] = [...given.figures];
  let text = ` ${given.text.trim().replace(/ +/g, ' ')} `;
  const year = (n: string): boolean => {
    const { v, or } = figures[Number(n)]!;
    return !or.length && v % ONE === 0n && v >= 2008n * ONE && v <= 2032n * ONE;
  };
  // "Close call today."
  text = text.replace(/ close (?=(?:call|friends?|mates?|second|by|enough|shave|relative|family|encounter)(?: |$))/g, ' near ');
  // "Back in 2021", and "ich hab 2021 1000 Dollar in ada gesteckt".
  text = text
    .replace(
      / (?:(?:back|damals|irgendwann|seit|schon|ever) )?(?:in|since|seit|im jahr|year|the year|anno|ende|anfang|mitte|sommer|winter|early|late|summer|spring|of|from|von|aus|until|bis|by|for) N(\d+)(?! (?:dollar\w*|bucks|usd|euro?s?|coins?|stueck|M\d+|worth))(?= )/g,
      (hit, n: string) => (year(n) ? ' damals' : hit),
    )
    .replace(/ N(\d+)(?= D\d+ )/g, (hit, n: string) =>
      year(n) && / (?:hab|habe|hatte|had|bought|put|paid|spent|kauft\w*) (?:\S+ ){0,3}N\d+ D\d+ /.test(text) ? ' damals' : hit,
    );
  text = text.replace(
    / (hab|habe|hatte|war) (ich |er |sie |es )?N(\d+) (?=(?:schon|bereits|mal|zuletzt|noch|damals) )/g,
    (hit, w: string, who: string | undefined, n: string) => (year(n) ? ` ${w} ${who ?? ''}damals ` : hit),
  );
  // "I bought my first one at 3200 in 2018."
  text = text.replace(
    / (?:(?:,|and|und|weil|because|cause|where) )?(?:i|ich) (?:bought|got|paid|had|hab|habe|hatte)((?: (?!damals )(?!M\d)[^ ,.!?]+){0,7}) damals(?= (?:[,.!?]|$))/g,
    (hit, mid: string) => (/ [ND]\d+/.test(mid) ? '' : hit),
  );
  // "So I can stop checking my phone": nothing about a stop.
  text = text
    .replace(patterned(`(?<! (?:my|the|a|den|der|dem|mein\\w*|put|set)) stop (${DOING})(?= )`, 'g'), ' quit $1')
    .replace(/ stop (?:the|this) (?:bleeding|madness|pain|nonsense|drama|rot)(?= )/g, ' ');
  // "I'm short on time", "long day": no trade each way.
  text = text
    .replace(/ short (?=(?:on|of) (?:time|cash|money|funds|sleep|breath|battery|patience|staff) )/g, ' low ')
    .replace(/ (?:to cut a |to make a )?(?:short version|long story short|long story)(?= )/g, ' anyway')
    .replace(
      / long (?=(?:day|days|week|weeks|night|nights|shift|drive|flight|walk|weekend|month|year|haul|shot|time|ago|enough|way|story|list|queue|line|wait|break) )/g,
      ' big ',
    )
    .replace(/ long (?:term|run)(?= )/g, ' later')
    .replace(/ short (?=(?:notice|break|night|walk|week|day|trip|video|squeeze) )/g, ' small ');
  // "My iPhone 12", "level 40", "at half past 11", "I'm 23": numbers that are nobody's amount.
  text = text
    .replace(
      /(?<! (?:more|mehr|bit|some|enough)) (iphone|ipad|galaxy|pixel|model|level|gate|room|channel|season|episode|chapter|wagen|gleis|zimmer|staffel|folge|kapitel|kanal|platform|bus|linie|windows|playstation|ps)(?: nr| no)? [NTX]\d+(?= )/g,
      ' $1',
    )
    .replace(
      / (im|i am|ich bin|turned|turning|turns|werd|werde|wird) N(\d+)(?: (?:years? old|jahre alt))?(?= (?:and|und|with|mit|now|jetzt|next|naechste\w*|morgen|tomorrow|today|heute|[,.!?]|$))/g,
      (hit, who: string, n: string) => {
        const { v, or } = figures[Number(n)]!;
        return !or.length &&
          v % ONE === 0n &&
          v >= 14n * ONE &&
          v <= 99n * ONE &&
          !/ (?:im|i am|ich bin) N\d+ (?:up|down|vorne|hinten)/.test(hit)
          ? ` ${who} old`
          : hit;
      },
    );
  // "Buy 100 eth, i mean dollars not coins", "für 200 euro, äh, dollar mein ich".
  const meant = UNIT.exec(text);
  if (meant) {
    const said = `${text.slice(0, meant.index)} `,
      sums = [...said.matchAll(/ ([NF])(\d+)(?= )/g)];
    if (sums.length === 1) text = said.replace(sums[0]![0], ` D${figures.push({ ...figures[Number(sums[0]![2])]!, is: 'D' }) - 1}`);
  }
  // "For max 200": so much and no more is the amount.
  if (
    (text.match(/ [ND]\d+(?= )/g) ?? []).length === 1 &&
    !/ (?:risk\w*|riskier\w*|stop|stopp|verlier\w*|lose|loss|verlust|minus) /.test(text)
  )
    text = text.replace(
      / (for|fuer|mit|with|um) (?:max|maximal|maximum|hoechstens|at most|up to|bis zu|no more than|nicht mehr als)(?= [ND]\d+ )/g,
      ' $1',
    );
  // "Take 2 hype off and put a stop …".
  text = text.replace(
    / take ([NSC]\d+) (of )?((?:my |the )*M\d+) off(?= (?:[,.]|and|und|then|$))/,
    (_hit, n: string, _of: string | undefined, m: string) => ` close ${n} of ${m}`,
  );
  // "A quarter of my cash": a share of what is free, and of no trade.
  text = text.replace(
    /(?: (?:a|the|one|ein|einen|das|die))? S(\d+) (?:of|vom|von|from|meines|des)(?: (?:my|the|all|meinem|dem|meines|mein|free|available|spare|freien?|freies|verfuegbaren))* (?:cash|money|geld|geldes|guthaben|guthabens|funds|budget|kohle|balance|dollars)(?= )/g,
    (hit, n: string) => {
      const f = figures[Number(n)]!;
      return f.v < ONE ? ` C${figures.push({ is: 'C', v: f.v * 100n, or: [] }) - 1} of my free money` : hit;
    },
  );
  // "A quarter of a grand", "half a dollar".
  text = text
    .replace(
      / S(\d+) (?:of |von |vom )(?:a |an |einem |nem |the )?([ND])(\d+)(?= (?:in|into|on|auf|for|fuer|worth|long|short|to|at|bei|,|$))/g,
      (hit, part: string, is: string, n: string) => {
        const [f, all] = [figures[Number(part)]!, figures[Number(n)]!];
        return f.v < ONE && !all.or.length && all.v === 1000n * ONE
          ? ` ${is}${figures.push({ is: is as 'N' | 'D', v: (f.v * all.v) / ONE, or: [] }) - 1}`
          : hit;
      },
    )
    .replace(/ (?:an? |einen? |nen? )?S(\d+) (?:of )?(?:an? )?(?:dollar|buck)(?= )/g, (hit, part: string) =>
      figures[Number(part)]!.v < ONE ? ` D${figures.push({ ...figures[Number(part)]!, is: 'D' }) - 1}` : hit,
    );
  // "Double leverage on 200 of eth", "with 200 on it, twice is plenty", "doppelt hebeln".
  text = text.replace(
    / (X\d+) (?:leverage|hebel) (?:on|for|auf|fuer|bei) ([ND]\d+ (?:(?:of|in|on|into|auf|worth|von) )?M\d+)(?= )/g,
    ' $2 with $1',
  );
  if (
    / M\d+ /.test(text) &&
    / [NDSC]\d+ /.test(text) &&
    !/ (?:risk|risiko|risking|riskier\w*|target|ziel) (?:\S+ ){0,4}(?:twice|double|doppelt\w*|zweimal) /.test(text)
  ) {
    const TWO = '(?:twice|two times|double|doppelt\\w*|zweifach\\w*|zweimal|zweier)',
      THREE = '(?:three times|triple|dreifach\\w*|dreimal|dreier)',
      were = [...text.matchAll(/ X(\d+)(?= )/g)],
      lever = (hit: string): string =>
        ` X${figures.push({ is: 'X', v: (patterned(` ${THREE}(?= |$)`).test(hit) ? 3n : 2n) * ONE, or: [] }) - 1}`;
    if (were.length < 2)
      for (const of of [
        patterned(
          ` (?:(?:keep|make|do|have|lets have|leave|mach|nimm) (?:it |that |es |das )?(?:at |to |with |auf |mit )?)?(?:${TWO}|${THREE}) (?:is|are|will be|reicht|genuegt|langt|ist)(?: (?:plenty|enough|fine|good|ok|okay|genug|gut|mir|voellig|auch|do|does it))*(?= (?:[,.!?]|$|and|und))`,
          'g',
        ),
        patterned(
          ` (?:(?:leverage|hebel|hebeln|geared|gehebelt|turn the leverage|bring the leverage|take the leverage|leverage down|leverage up)(?: (?:down|up|runter|rauf|it|of|von|at|to|auf|mit|um|das|die|sache))* (?:${TWO}|${THREE})|(?:zu |auf |mit )?(?:${TWO}|${THREE}) (?:hebeln|leveraged|geared|zaehlen|gerechnet))(?= )`,
          'g',
        ),
        ...(were.length
          ? [
              patterned(
                ` (?:keep|make|do|leave|mach|nimm) (?:it |that |es |das )?(?:at |to |with |auf |mit )?(?:${TWO}|${THREE})(?= (?:[,.!?]|$))`,
                'g',
              ),
            ]
          : [patterned(` (?:zu|einfach mal|at) (?:${TWO}|${THREE})(?= (?:[,.!?]|$))`, 'g')]),
      ])
        text = text.replace(of, lever);
  }
  // "1000 in eth, hmm that's a lot, do half of that".
  text = text.replace(
    / (?:, )?(?:(?:hmm|oh|ah|ach|puh|uff|uh|wow|nee|no) (?:, )?)?(?:thats|its|that is|das ist|ist) (?:a lot|a bit much|too much|way too much|zu viel|viel|ganz schoen viel|bisschen viel|ein bisschen viel)(?: ,)? (?:do|make it|make that|lets do|mach|nimm|lieber|nehmen wir)(?= (?:just |only |nur |lieber )?[ND]\d+ )/g,
    ' no make it',
  );
  // "Out if it falls five percent or if it rises ten."
  const MOVES =
    '(?:falls?|drops?|rises?|climbs?|goes up|goes down|gains?|loses?|gets to|is up|is down|faellt|steigt|sinkt|verliert|gewinnt)';
  text = text.replace(
    patterned(
      `( ${MOVES}(?: by| um)? C\\d+(?: ,)?) (or|oder) (?:if|when|wenn|falls|sobald) (?:it|he|she|er|es|sie|der|die|das)(?= ${MOVES}(?: by| um)? [CN]\\d+ )`,
    ),
    '$1 $2',
  );
  // "Goes 10 percent either way": up or down as much.
  text = text.replace(
    / (?:goes|moves?|moved|geht|gehen|bewegt sich|changes?|aendert sich|swings?|schwankt|is)(?: (?:by|um|about|etwa|more than|mehr als))* (C\d+)(?: ,)? (?:either way|in either direction|either direction|in any direction|in (?:irgendeine|eine der beiden|beide) richtung(?:en)?|egal in welche richtung(?: es geht)?|egal wohin|whichever way|up or down|hoch oder runter|rauf oder runter|nach oben oder unten|in either way)(?= )/,
    ' rises $1 or falls $1',
  );
  text = text.replace(
    / (C\d+) (?:in (?:irgendeine|eine der beiden|beide) richtung(?:en)?|egal in welche richtung|hoch oder runter|rauf oder runter|nach oben oder unten)(?: (?:geht|bewegt|laeuft|macht))?(?= )/,
    ' rises $1 or falls $1',
  );
  // "Delete the stop on eth and set a new one at 1550", "stop weg und neuer bei 1550".
  text = text
    .replace(
      / (?:delete|remove|cancel|scrap|kill|drop|take off|loesch\w*|entfern\w*|nimm|streich\w*)(?: (?:the|my|den|die|das|mein\w*|alte\w*|old|current|jetzigen))* (stop|stopp|target|ziel|tp|sl)((?: (?:on|for|from|bei|von|vom|auf|of|my|the|mein\w*|dem|M\d+))*)(?: (?:weg|raus|off))?(?: (?:,|and|und|then|dann))+(?: (?:set|put|place|setz\w*|mach\w*|leg\w*|pack\w*|add|make|gib|me|mir|a|an|the|einen?|den|nen|dafuer|stattdessen|instead))* (?:new one|new stop|new target|new|neuen?|neuer|neues|it|ihn|es)(?: (?:stop|stopp|target|ziel|one))?(?: (?:in|at|to|auf|bei|zu|on))+ ([ND]\d+)(?= )/,
      ' set the $1$2 to $3',
    )
    .replace(
      / (stop|stopp|target|ziel|tp|sl) (?:weg|raus|off|gone)(?: (?:,|and|und|dann|then))+ (?:(?:new|neue\w*)(?: (?:one|stop|stopp|target|ziel))?)(?: (?:at|auf|bei|zu|to))+ ([ND]\d+)(?= )/,
      ' $1 $2',
    );
  // "Out at 55, no 56": the second one counts.
  text = text.replace(
    / (not |nicht )?([NDCXR])(\d+)(?: ,)?(?: (?:no|nee|nein|noe|nah|sorry|quatsch|i mean|ich meine|wait|warte|aeh|uh|make that|or rather|besser|lieber|ach|moment|actually))+(?: ,)? ([NDCXR])(\d+)(?= (?:,|[.!]|$|and|und|target|stop|stopp|ziel|tp|sl|with|mit|please|bitte))/g,
    (hit, not: string | undefined, a: string, m: string, b: string, n: string, at: number, whole: string) => {
      const [x, y] = [figures[Number(m)]!, figures[Number(n)]!];
      if (not || x.or.length || y.or.length || !(a === b || (/[ND]/.test(a) && /[ND]/.test(b))) || x.v > y.v * 3n || y.v > x.v * 3n)
        return hit;
      // And taken back altogether after that.
      if (/ (?:leave|forget|vergiss|lass|lasse|nothing|gar nicht|never mind|nevermind|no|nee|nein) /.test(whole.slice(at + hit.length)))
        return hit;
      return a === b ? ` ${b}${n}` : ` D${b === 'D' ? n : figures.push({ ...y, is: 'D' }) - 1}`;
    },
  );
  // "If hype puts on six percent".
  text = text.replace(/ (?:puts?|tacks?|piles?) on(?= [CD]\d+ )/g, ' rises');
  // "Up five percent or down three": three percent.
  {
    const told =
      / (?:alert|alarm|tell|ping|notify|bescheid|sag|melde?|meld|nachricht|benachrichtig\w*|warn\w*|push|heads up|shout|know|remind|meldung|gib) /.test(
        text,
      );
    const WAY =
        '(?:up|down|plus|minus|by|um|falls?|drops?|rises?|steigt|faellt|sinkt|climbs?|gains?|loses?|hoch|runter|goes|geht|it|er|es|der|nach|oben|unten|another|only|nur|or|oder|and|und|if|wenn|when|the|way|higher|lower|more|mehr)',
      small = (n: string): boolean => figures[Number(n)]!.v <= 50n * ONE;
    text = text
      .replace(
        patterned(
          ` C(\\d+)((?: ,)?(?: ${WAY})+) N(\\d+)(?= (?:${WAY} ?)*(?:[,.!?] ?)*$| (?:either|percent|prozent|please|bitte|on|bei|for|fuer|in|way|then|dann|and|und) )`,
          'g',
        ),
        (hit, a: string, mid: string, b: string) =>
          / (?:or|oder|and|und) /.test(`${mid} `) &&
          small(b) &&
          (told || / (?:up|down|plus|minus|hoch|runter|gains?|loses?|rises?|falls?|drops?)$/.test(mid))
            ? ` C${a}${mid} C${figures.push({ ...figures[Number(b)]!, is: 'C' }) - 1}`
            : hit,
      )
      .replace(
        patterned(` (${WAY}) N(\\d+)((?: ,)?(?: ${WAY})+) C(\\d+)(?= )`, 'g'),
        (hit, w: string, a: string, mid: string, b: string) =>
          told &&
          / (?:or|oder|and|und) /.test(`${mid} `) &&
          small(a) &&
          / (?:up|plus|minus|down|hoch|runter|by|um|falls?|drops?|rises?|steigt|faellt|sinkt) $/.test(` ${w} `)
            ? ` ${w} C${figures.push({ ...figures[Number(a)]!, is: 'C' }) - 1}${mid} C${b}`
            : hit,
      );
  }
  // "One more thing, …", "ach ja, noch was: …".
  text = text.replace(
    /^(?: (?:(?:oh|ach|ok|okay|and|und|also|ja|yeah|so|right|alright|cool|gut|danke|thanks|great|super))*(?: ,)?)* (?:one more thing|one last thing|one other thing|another thing|next thing|noch was|noch etwas|noch eins|eins noch|eine sache noch|noch eine sache|und dann noch)(?: ,| \.)?(?= )/,
    ' ',
  );
  // "As much eth as I can", "so viel sol wie geht", "bitcoin mit allem was ich hab".
  text = text
    .replace(
      / (?:as much|as many|so viele?)(?: (?:of|vom|von))? (M\d+) (?:as|wie) (?:i can(?: (?:afford|get|buy))?|possible|my money (?:buys|allows)|geht|moeglich|ich kann|ich mir leisten kann|drin ist)(?= )/g,
      ' $1 with all my cash',
    )
    .replace(
      / (?:with|mit) (?:everything|all|allem|alles|all the (?:money|cash)|dem ganzen geld)(?: (?:that|was|das))? (?:ive got|i have|i got|i own|ich hab|ich habe|da ist)(?=(?: (?:left|free|noch|frei|uebrig))?(?: [.!,]| $))/g,
      ' with all my cash',
    );
  // With nothing said of what to do, it is bought.
  text = text.replace(
    /^((?: (?:ok|okay|so|please|bitte|ich will|i want|just|einfach))*) (M\d+) with all my cash(?=(?: (?:please|bitte))*(?: [.!])* $)/,
    '$1 buy $2 with all my cash',
  );
  text = text.replace(/ (?:buy|kauf\w*) (?:it all|everything|them all|all of them|alles|alle) (?:back|zurueck)(?= )/, ' close all shorts');
  text = text.replace(/ (?:gamble|wager)(?= (?:[^ ]+ ){0,2}[ND]\d+(?: (?:dollars?|bucks))? (?:on|in|into) )/g, ' put');
  // "Take some off the table on btc", "lock in some profit": how much is still to be said.
  text = text.replace(
    / (?:take|lock in|bank|book|secure|grab|cash in|nimm|sicher\w*|mach)(?: (?:me|mir|mal|bitte))* (?:some|a bit(?: of)?|a little(?: bit)?(?: of)?|etwas|ein bisschen|n bisschen|ein paar|einen teil(?: vom| von| der)?|ein teil(?: vom| von| der)?|partial)(?: (?:of|my|the|mein\w*|den|die))* (?:off the table|off|profits?|gains?|gewinne?s?|vom tisch|money)(?: (?:mit|raus))?(?: (?:on|from|in|of|with|bei|beim|von|vom|aus|mit|my|the|mein\w*|dem|der|den))+ (M\d+)(?= )/,
    ' close some of $1',
  );
  // "Trim btc by a third, rest at be".
  if (/ [SC]\d+ /.test(text))
    text = text.replace(
      / (?:(?:the|den|and|und|,) )*rest (?:at|to|auf|bei) (?:be|b e|break ?even|entry|my entry|einstand|einstieg)(?= (?:[,.!?] )*$)/,
      ' and move the stop to entry',
    );
  let stops = false;
  // "Long btc 100 with a tight stop": where it goes is still to be said.
  if (!/ (?:stop|stopp|sl)(?: loss)? (?:.* )?[NDCSR]\d+ /.test(text) && / (?:long|short|buy|kauf\w*) /.test(text) && / [ND]\d+ /.test(text))
    text = text.replace(
      / (?:(?:and|und|,) )*(?:with|mit|and|und|plus) (?:a|an|nem|einem|some|nen|einen|the) (?:(?:tight|small|close|protective|safety|wide|normal|eng\w*|knapp\w*|klein\w*|weit\w*|decent|good|gut\w*) )*(?:stop|stopp|stop loss|stoploss|sl)(?= (?:[,.!?] )*$)/,
      () => ((stops = true), ''),
    );
  if (stops) text = text.replace(/ (?:buy|kauf|kaufe)(?= )/, ' long');
  // "Forget the btc thing, long eth 100": the other one is what counts.
  text = text.replace(
    /^((?: (?:ok|okay|no|nee|nein|ach|actually|ah|oh|,))*) (?:forget|scrap|never ?mind|skip|leave|vergiss|lass)(?: (?:about|the|das|die|den|mal|mit|that|this|dem|der))* (M\d+)(?: (?:thing|one|idea|plan|sache|ding|idee)(?: [,.;])?| [,.;])(?: (?:and|und|just|lieber|rather|instead|then|dann))*(?= (?:(?!order|stop|target|alert|margin)[^ ]+ )*?(?:long|short|buy|kauf\w*|put) )(?= .*[ND]\d+ )/,
    '$1',
  );
  // "Short sol with all I have": all that is free, and nothing of the trade that is there.
  if (/ (?:long|short) /.test(text))
    text = text
      .replace(
        / with (?:all my cash|everything|it all|all my money|all of my money)(?= )/,
        () => ` with C${figures.push({ is: 'C', v: 100n * ONE, or: [] }) - 1} of my free money`,
      )
      .replace(
        / (?:with|mit) ([SC]\d+) (?:of|von|vom)(?: (?:what|all|everything|allem|dem|was))+ (?:i have|i got|ive got|i own|ich hab|ich habe)(?= )/,
        ' with $1 of my free money',
      );
  // "Max 100 on eth, long", "as much eth as 200 gets me".
  text = text
    .replace(
      /^((?: (?:ok|okay|so|please|bitte))*) (?:max|maximum|maximal|hoechstens|at most|up to|bis zu) ([ND]\d+)(?= (?:dollars? |bucks )?(?:on|in|into|auf|of) M\d+ (?:long|short) )/,
      '$1 $2',
    )
    .replace(
      / (?:as much|as many|so viele?) (?:of )?(M\d+) (?:as|wie) ([ND]\d+)(?: (?:dollars?|bucks))? (?:gets?|buys?|will get|will buy|can buy|can get|hergeben|hergibt|bringen|kaufen|kauft|reichen|reicht)(?: (?:me|mir))?(?= )/,
      ' $2 dollars of $1',
    );
  // "I have a stop at 46 on btc, right?" asks whether it is so.
  if (
    /^(?: (?:and|und|so|ok|okay|also|aber|but))* (?:i have|ive got|i got|i ve got|there is|theres|ich hab|ich habe|ich hatte|es gibt|da ist|my|mein\w*) (?:[^ ]+ )*(?:stop|stopp|sl|target|ziel|tp|order|alert|alarm) (?:[^ ]+ )*(?:right|correct|yes|yeah|oder|richtig|ne|gell|stimmts|or not|oder nicht|isnt it|dont i|havent i)(?: [.?!])* $/.test(
      text,
    ) &&
    !/ (?:set|move|put|make|setz\w*|mach\w*|change|cancel|close|sell|buy) /.test(text)
  )
    text = ` do i have a stop ${text.trim()} ? `;
  // "Short at 51k, stop 52k, actually screw the limit, just go in at market": the price before it is gone.
  text = text.replace(
    / (?:at|bei|auf|ab) [ND]\d+((?: (?!at |bei |auf |actually)[^ ]+){0,6})(?: ,)? (?:actually|no|nee|nein|wait|doch|lieber|ach)(?: (?:,|no|nee|doch|lieber|screw|forget|scrap|skip|vergiss|lass|the|das|limit|price|just|einfach|go|in|geh|rein|mach|do|it|es))* (?:at|zum) (?:the |dem )?(?:market|marktpreis|market price|current price|aktuellen (?:kurs|preis))(?= (?:[,.!]|$|and|und))/,
    '$1',
  );
  // "Market order long sol 100": at once, the way every order without a price goes.
  if (/ (?:long|short|buy|sell|close|kauf\w*|verkauf\w*) /.test(text))
    text = text.replace(
      / (?:(?:(?:at|a|by|as|per|via|zum|als) )*market ?order|(?:at|zum) (?:the )?(?:market|marktpreis|market price|current price|aktuellen (?:kurs|preis)))(?= )(?! (?:of|is))/,
      ' ',
    );
  // "Target on eth is too far, 1650 is fine", "btc ziel ist zu hoch, nimm 52".
  text = text.replace(
    /^(?: (?:the|my|der|die|das|den|mein\w*|ok|also|so))* (?:(M\d+) (stop|stopp|sl|target|ziel|tp)|(stop|stopp|sl|target|ziel|tp) (?:on|for|bei|beim|von|vom|fuer) (?:the |my |dem |den )?(M\d+))(?: (?:is|ist|sits|sitzt|liegt|seems|a|bit|way|mir|etwas|viel|just|echt))* (?:too|zu) [a-z]+(?: [,.;])?(?: (?:and|und|so|please|bitte|make|it|put|mach|nimm|take|lieber|rather|use|go|with|to|at|auf|ihn|es|reicht|better|besser|move|setz|leg|set))* ([ND]\d+)(?: (?:is|ist|would|waere|will|reicht|passt|fine|ok|okay|enough|better|besser|be|do|instead|please|bitte|genug|gut|good|will|langt))*(?=(?: [.!])* $)/,
    (_hit, a: string | undefined, b: string | undefined, c: string | undefined, d: string | undefined, fig: string) =>
      ` set the ${(b ?? c)!.startsWith('s') ? 'stop' : 'target'} of ${(a ?? d)!} to ${fig}`,
  );
  text = text
    // "By hype under 65": buy, as it is heard.
    .replace(/^((?: (?:ok|okay|please|just|so))*) by(?= (?:some |a |the |[ND]\d+ (?:dollars? |bucks |worth )?(?:of )?)?M\d+ )/, '$1 buy')
    // "Ich will Nvidia, aber nicht über 135".
    .replace(
      /^((?: (?:ok|okay|so|ja|yes|well|also))*) (?:i want|id like|i would like|i need|ich will|ich moechte|ich haett\w*(?: gern\w*)?|ich nehme|will|want) (M\d+)(?: ,)? (?:but |aber )?(?:not|nicht|nie|never|only|nur|erst)(?: (?:for|fuer|zu|at))? (?:over|above|ueber|under|below|unter|more than|mehr als)(?= [ND]\d+(?: (?:dollars?|please|bitte))*(?: [.!])* $)/,
      '$1 buy $2 at',
    )
    // "Stop und Ziel beim Hype entfernen".
    .replace(
      /^((?: (?:bitte|mal|please|den|das|die|mein\w*|the|my))*) (?:stop|stopp|sl) (?:und|and|,) (?:(?:den|das|mein\w*|the|my) )*(?:ziel|target|tp)(?: (?:bei|beim|von|vom|on|for|fuer|auf|in|dem|der|den|the|my|mein\w*))+ (M\d+)(?: (?:bitte|mal|please|komplett|beide|both|wieder))* (?:entfernen|raus|weg|loeschen|rausnehmen|wegmachen|off|out|away|streichen|aufheben|gone)(?=(?: (?:bitte|please))*(?: [.!])* $)/,
      '$1 remove the stop and the target of $2',
    )
    // "10 percent in ada, 10 in doge": the same kind of number.
    .replace(
      /( C(\d+) (?:in|into|on|auf) M\d+(?: (?:,|and|und))+) N(\d+)(?= (?:in|into|on|auf) M\d+ )/,
      (_hit, before: string, _c: string, n: string) => `${before} C${figures.push({ ...figures[Number(n)]!, is: 'C' }) - 1}`,
    )
    .replace(
      /(?: (?:and|und|,))* (?:the|den|der) rest (?:i(?:ll)? (?:keep|leave|hold)|lass ich|lasse ich|behalt ich|behalte ich|bleibt|stays)(?: (?:it|so|liegen|stehen|cash|as cash|alone|there))*(?=(?: [.!])* $)/,
      '',
    );
  text = text.replace(/ take the (?:money|profits?|cash|win) and run(?= )/, / M\d+ /.test(text) ? ' close it' : ' close');
  // "Sell half of btc, eth and hype": of each of them.
  text = text.replace(
    /^((?: (?:ok|okay|so|please|bitte|just|can you|kannst du))*) (?:sell|close|dump|cut|trim|take|verkauf\w*|schliess\w*|mach)(?: (?:me|mir|mal|bitte|off|die|the|den))* ([SC]\d+)(?: (?:off|of|from|von|vom|bei|beim|my|the|mein\w*|den|dem|der|both|beiden))*((?: (?:(?:,|and|und|my|mein\w*|von|of|bei) )*M\d+){2,})(?=(?: (?:zu|dicht|raus|weg|please|bitte|schliessen|verkaufen|off|each|jeweils))*(?: [.!])* $)/,
    (_hit, pre: string, part: string, those: string) =>
      `${pre} ${(those.match(/M\d+/g) ?? []).map((m) => `close ${part} of my ${m}`).join(' and ')}`,
  );
  // "Die Hälfte von btc und eth verkaufen".
  text = text.replace(
    /^((?: (?:ok|okay|so|please|bitte))*)(?: (?:die|den|das|je|jeweils))* ([SC]\d+) (?:von|vom|bei|of)((?: (?:(?:,|und|and|my|mein\w*|von|vom) )*M\d+){2,} )(?:verkaufen|schliessen|zumachen|zu|dicht|raus|weg|abstossen|closen)(?=(?: (?:bitte|please))*(?: [.!])* $)/,
    (_hit, pre: string, part: string, those: string) =>
      `${pre} ${(those.match(/M\d+/g) ?? []).map((m) => `close ${part} of my ${m}`).join(' and ')}`,
  );
  // "2 percent stop, sorry I meant 2 percent risk": the last word for it counts.
  text = text.replace(
    /( (?:,|and|und|with|mit|a|an|einem|nem))* (?:(C\d+) (?:stop|stopp|sl|target|ziel)|(?:stop|stopp|sl|target|ziel) (?:at |of |bei |von )?(C\d+)) (?:[,.;] )?(?:(?:no|nee|nein|sorry|wait|warte|aeh|aehm|uh|um|quatsch|ach|i|ich|actually|,|halt|oh) )*(?:mean|meant|meine|meinte|rather|vielmehr) (?:(?:a|an|the|with|mit|einem?|to) )*(?:(?:risk|risiko|riskier\w*) (?:of |von )?(C\d+)|(C\d+) (?:risk|risiko))(?= )/,
    (_hit, _w: string | undefined, _a: string | undefined, _b: string | undefined, c: string | undefined, d: string | undefined) =>
      ` , risk ${(c ?? d)!}`,
  );
  // "Stop 5 percent, no I mean target 5 percent", "3 percent target, sorry, I meant stop".
  {
    const END = '(stop|stopp|sl|target|ziel|tp|take profit)(?: loss)?',
      ON = '((?: (?:on|for|bei|beim|von|fuer|auf) (?:(?:my|the|dem|den) )?M\\d+)?)',
      AT = '(?: (?:at|of|to|bei|auf|von|is))*',
      SORRY =
        '(?:[,.;] )?(?:(?:no|nee|nein|sorry|wait|warte|aeh|aehm|uh|um|quatsch|ach|i|ich|actually|,|halt|oh|the|den|das|a) )*(?:mean|meant|meine|meinte)(?: (?:the|a|an|den|das|der|as|als))*',
      kind = (w: string): string => (w.startsWith('s') ? 'stop' : 'target');
    text = text.replace(
      patterned(` (?:${END}${ON}${AT} ([NCD]\\d+)|([NCD]\\d+) ${END}${ON}) ${SORRY} ${END}(?:${AT} ([NCD]\\d+))?(?= )`),
      (hit, a?: string, m1?: string, f?: string, g?: string, b?: string, m2?: string, c?: string, to?: string) =>
        kind((a ?? b)!) !== kind(c!) ? ` ${kind(c!)}${m1 ?? m2 ?? ''} ${(to ?? f ?? g)!}` : hit,
    );
  }
  // "Kein festes Ziel".
  text = text.replace(
    / (?:kein|keinen|no|without|ohne)(?: (?:a|ein))? (?:festes|festen|fester|fixed|specific|bestimmtes|richtiges|real|set) (ziel|target|stop|stopp)(?= )/g,
    ' no $1',
  );
  // "Ein Viertel von dem zu, was im Plus ist": what they are up with.
  text = text.replace(
    / ([SC]\d+) von (?:dem|denen|allem|allen) (?:zu|raus|weg|dicht|verkaufen|schliessen)(?: ,)? (?:was|die|das|wo ich) im (plus|minus) (?:ist|sind|bin|liegt|liegen|stehen|steht)(?= )/,
    (_hit, part: string, way: string) => ` ${part} von allen trades zu die im ${way} sind`,
  );
  // "Wait till ether is back at 1500, then buy one".
  if (new Set(text.match(/ M\d+(?= )/g)).size === 1)
    text = text.replace(
      / (then|dann|and|und) (buy|get|grab|kauf\w*|hol\w*)(?: (?:me|mir))? (?:one|einen|eins)(?= (?:[,.!] )*$)/,
      (_hit, a: string, b: string) => ` ${a} ${b} N${figures.push({ is: 'N', v: ONE, or: [] }) - 1} coins`,
    );
  // "Cancel my order and put it at 44k instead": the order is moved.
  text = text.replace(
    /^((?: (?:please|bitte|ok|so))*) (?:cancel|pull|storniere?|nimm|loesche?) (?:my|the|that|die|den|meine?n?)( M\d+)? (?:order|bid|kauforder|auftrag)(?: (?:raus|weg))? (?:and|und)(?: (?:just|then|dann))* (?:put|place|set|setze?|leg|lege|stell|stelle) (?:it|sie|ihn|die|den)(?: (?:back|in|again|wieder|stattdessen|lieber|dafuer))* (?:at|to|auf|bei) ([ND]\d+)(?: (?:instead|please|bitte|stattdessen|rein|wieder))*(?=(?: [.!])* $)/,
    (_hit, a: string, m: string | undefined, n: string) => `${a} move my${m ?? ''} order to ${n}`,
  );
  // "Trump just posted about crypto again, buy btc": the man, not the coin.
  text = text.replace(
    /^((?: (?:ok|so|oh|ach|wow|great|na toll|und|and))*) (?:M\d+|trump|elon|musk|elon musk|powell) (?:just|hat|has|is|ist|schon|wieder|again|gerade)(?: (?:just|gerade|schon|wieder|again|was|etwas|something|about|ueber|zu))*(?: (?:crypto|krypto|tariffs|zoelle|zoellen|zoelle\w*))? (?:posted|tweeted|spoke|said|talking|speaking|tweeting|posting|getwittert|gepostet|gesagt|geredet)(?: (?!M\d|[NDSC]\d)[a-z]+){0,6} ,(?= )/,
    '$1',
  );
  // "I think tesla is going to tank after earnings, get me in for 200 bucks", "nvidia wird crashen, hol mich rein mit 200".
  text = text.replace(
    /^(?: (?:i think|i reckon|i bet|ich glaube|ich glaub|ich denke|bin sicher|im sure))?(?: ,)?(?: (?:dass|that))? (M\d+)((?: (?!(?:not|nicht|nie|never|kein\w*|dont|wont|isnt|if|wenn|when|falls|after that)(?= ))[a-z]+){0,7})(?: [,.])?(?: (?:so|also|and|und|drum|deshalb))? (?:(?:get|put|bring|hol) (?:me|mich|mir) (?:da )?(?:in|rein)|im in|bin dabei|ich bin dabei|lass mich rein|let me in)(?: (?:for|with|mit|fuer))? (D\d+)(?= (?:[,.!] )*$)/,
    (hit, m: string, talk: string, d: string) => {
      const down = DOWNS.test(`${talk} `),
        up = UPS.test(`${talk} `);
      return down === up ? hit : ` ${up ? 'long' : 'short'} ${m} for ${d}`;
    },
  );
  // "3x statt 5x bei eth".
  text = text.replace(
    /^((?: (?:please|bitte|ok|so))*) (?:make|mach\w*|do|take|nimm|use|go|set|setz\w*|i want|ich will)(?: (?:it|mal|bitte|mir|lieber|to))* (X\d+)(?: (?:leverage|hebel))? (?:instead of|statt|anstatt|not|nicht|rather than) X\d+ (?:on|bei|auf|for|fuer)(?: (?:my|the|den|dem|die|meine?[mn]?))* (M\d+)(?= (?:[,.!] )*$)/,
    (_hit, a: string, x: string, m: string) => `${a} set the leverage of ${m} to ${x}`,
  );
  // "I don't want to lose more than 20 dollars, long eth 400".
  text = text.replace(
    /^ (?:(?:i|ich) (?:dont|do not|will|moechte|wanna|want to|never want to)(?: (?:want to|wanna|nicht|not))? (?:lose |verlieren )?(?:more than|mehr als|hoechstens|max|at most) (D\d+)(?: (?:verlieren|lose))?) (?:,|\.|and|und|so|also|but|aber) ((?:long|short|buy|kauf|kaufe) M\d+ (?:for |with |mit |fuer )?[ND]\d+)(?= (?:[,.!] )*$)/,
    (hit, lost: string, what: string) => (/ (?:lose|verlieren) /.test(hit) ? ` ${what} max loss ${lost}` : hit),
  );
  // "I want out of ether at 1700 or at the latest at 1500".
  text = text.replace(
    /^(?: (?:i want|i wanna|get me|ich will|i need|let me|want))* (?:out of|out|raus aus|raus)(?: (?:my|the|dem|der|bei|meinem))* (M\d+)(?: (?:raus))? (?:at|bei|zu|either at) ([ND]\d+) (?:or|oder)(?: (?:at the latest|spaetestens|worst case|otherwise|sonst|im notfall|schlimmstenfalls))?(?: (?:at|bei|zu))? ([ND]\d+)(?= (?:[,.!] )*$)/,
    (_hit, m: string, a: string, b: string) => ` sell ${m} at ${a} or ${b} whichever comes first`,
  );
  // "Make btc smaller by a third".
  text = text.replace(
    /^((?: (?:please|bitte|ok|so|can you|kannst du))*) (?:make|mach\w*)(?: (?:my|the|mein\w*|den|die|das|mal|bitte))* (M\d+)(?: (?:long|short|trade|position))* (?:smaller|kleiner)(?: (?:by|um|a|an?|ein\w*|about|etwa))* ([SC]\d+)(?= (?:[,.!] )*$)/,
    (_hit, a: string, m: string, part: string) => `${a} close ${part} of my ${m}`,
  );
  // "Apple shares for 250", "a bit more eth, like 50".
  text = text.replace(
    /^((?: (?:please|bitte|ok|so))*) (M\d+) (?:shares?|stocks?|aktien?) (?:for|fuer|worth) ([ND]\d+)(?= )/,
    '$1 buy $2 for $3',
  );
  text = text.replace(
    / (buy|get|grab|kauf\w*|hol\w*)(?: (?:me|mir|mal|just|nur|noch))* (?:(?:a )?(?:little )?(?:bit )?more|a (?:little )?(?:bit )?(?:more )?(?:of )?|(?:ein )?(?:bisschen|wenig)(?: mehr)?|etwas(?: mehr)?) ?(M\d+)(?: ,)? (?:like|say|about|maybe|sagen wir|so|etwa|vielleicht)(?: (?:um|about|for|fuer|mal|so))* ([ND]\d+)(?= (?:[,.!] )*$)/,
    (_hit, buys: string, m: string, n: string) => ` ${buys} ${m} for ${n}`,
  );
  // "100 on btc and tell me when it hits 52".
  text = text.replace(/^ ([ND]\d+) (?:on|auf|in|into) (M\d+) (?=(?:and|und) (?:tell|let|ping|sag|alert|gib|warn)\w* )/, ' put $1 on $2 ');
  // "Long btc with 1 percent of my account, stop 47500": so much goes in.
  if (!/ (?:risk\w*|risik\w*|los\w*|verlier\w*|verlust\w*|riskier\w*|down) /.test(text))
    text = text.replace(
      / (with|mit) (C\d+) (?:of|von|vom) (?:(?:my|the|mein\w*|dem|total|whole|ganzen|gesamten) )*(?:account|money|balance|portfolio|konto|geld|guthaben|kapital|depot)(?=.* (?:stop|stopp|sl) )/,
      ' $1 $2 of my free money',
    );
  // "Btc raus, sol rein mit zweihundert".
  text = text.replace(
    /^((?: (?:please|bitte|ok|so))*) (M\d+)(?: (?:long|short))? (?:raus|out|weg)(?: (?:,|and|und|dafuer))* (M\d+) (?:rein|in)(?= (?:(?:with|mit|for|fuer) )?[ND]\d+ (?:[,.!] )*$)/,
    (hit, a: string, m: string, n: string) => (m === n ? hit : `${a} close my ${m} and buy ${n}`),
  );
  // "Hebel runter auf 2 bei allen".
  text = text.replace(
    /^((?: (?:please|bitte|ok|so|den|the))*) (?:leverage|hebel)(?: (?:down|up|runter|rauf|hoch|bitte|ueberall|everywhere))* (?:to|auf) ([NX]\d+) (?:on|for|bei|auf|fuer) (?:all|everything|every trade|allen?|allem|all of them|alles)(?= (?:[,.!] )*$)/,
    (_hit, a: string, x: string) =>
      `${a} leverage on all my trades ${x[0] === 'X' ? x : `X${figures.push({ is: 'X', v: figures[Number(x.slice(1))]!.v, or: [] }) - 1}`}`,
  );
  // "Wait, the first one, litecoin": one of the names, and no single coin.
  text = text.replace(/ (?:the|das|die|der) (?:first|second|last|other|erste|zweite|letzte|andere) N(\d+)(?= M\d+ )/g, (hit, n: string) =>
    figures[Number(n)]!.v === ONE ? '' : hit,
  );
  // "If btc falls under 47500 just sell everything i have in it": all of that one.
  if (new Set(text.match(/ M\d+(?= )/g)).size === 1)
    text = text.replace(
      /^ (if|when|wenn|sobald|falls)( M\d+)( .{3,60}?)(?: ,)?(?: (?:just|then|dann|bitte|please))* (?:sell|close|dump|verkauf\w*|schliess\w*) (?:everything|all|alles)(?: (?:that|was))? (?:i|ich) (?:(?:have|own|hold|got) (?:in|of) (?:it|that)|(?:davon|darin|drin) (?:habe?|halte|besitze))(?= (?:[,.!] )*$)/,
      (_hit, when: string, m: string, how: string) => ` ${when}${m}${how} , close my${m}`,
    );
  // "My wife says I should sell but I want 200 more": what others say is no wish.
  text = text.replace(
    /^ (?:my|mein\w*) [a-z]+ (?:says|said|thinks|meint|sagt|findet|wants me to|keeps telling me)(?: (?!M\d|[A-Z]\d)[a-z]+){1,8}(?: ,)? (?:but|aber) (?=(?:i want|ich will|lets|ill|im going to|ich moechte|i) )/,
    ' ',
  );
  // "Von meinem freien Geld ein Viertel nehmen und damit Ether kaufen".
  text = text.replace(
    /^((?: (?:please|bitte|ok|so))*) (?:nimm )?(?:from|of|von|vom) (?:my |the |mein\w* |dem )*(?:free|freien?|verfuegbaren?|available|spare) (?:money|cash|geld|guthaben|cash|kapital)(?: ,)?(?: (?:take|nimm|bitte|mal|a|an|ein|eine|einen))* ([SC]\d+)(?: (?:nehmen|take))? (?:and|und) (?:(?:with it|damit|davon) )?(?:(?:buy|kauf\w*|get|hol\w*) (M\d+)|(M\d+) (?:kaufen|holen))(?:(?: with it| davon| damit))?(?= (?:[,.!] )*$)/,
    (_hit, a: string, part: string, m: string | undefined, n: string | undefined) => `${a} buy ${m ?? n} with ${part} of my free money`,
  );
  // "…, das Kursziel soll bleiben", "…, keep the stop": what stays, behind something else that goes.
  text = text.replace(
    /( (?:raus|rausnehmen|weg|wegmachen|entfernen|loeschen|remove|off|out|delete|cancel|gone)(?: (?:bitte|please))?)(?: ,)?(?: (?:and|und|aber|but))?(?: (?:(?:den|das|der|the|my|mein\w*) (?:stop|stopp|sl|target|ziel|kursziel|tp|take profit|stop loss|stopp loss) (?:soll|kann|darf|should|can)(?: (?:bitte|aber|noch))* (?:bleiben|drinbleiben|drin bleiben|stehen bleiben|stay)| (?:keep|leave) (?:the|my) (?:stop|target|tp|sl|stop loss|take profit)))(?= (?:[,.!] )*$)/,
    '$1',
  );
  // "Take profit on hype at 76, don't put a stop on it".
  text = text.replace(
    /( (?:target|ziel|tp|take profit) .*?)(?: ,)?(?: (?:and|und|but|aber))? (?:(?:dont|do not) (?:put|set|add|need|want) (?:a |any )?stop(?: loss)?|(?:aber )?kein(?:en)? stop\w*)(?: (?:on|for) (?:it|that|there)| there| dazu| dabei| setzen)*(?= (?:[,.!] )*$)/,
    (hit, before: string) => (/ (?:long|short|buy|kauf\w*) /.test(text) ? `${before} no stop` : hit),
  );
  // "Pack 75 margin on my eth long, der ist mir zu nah an der Liquidation": why, behind a comma.
  if (/^.* (?:[NDCSXR]\d+|M\d+) .* ,/.test(text))
    text = text.replace(
      /^((?: [^ ]+){3,}?) , (?:der|die|das|it|its|that|thats|er|sie|es|he|this)(?: (?:ist|hat|is|has|was|war|had|just|mir|keeps|feels|looks|sieht|macht|makes))(?: (?!(?:stop|stopp|sl|target|ziel|tp|long|short|buy|sell|close|if|wenn|when|but|aber|and|und|then|dann|so|soll|should|must|muss|not|nicht|wrong|falsch|quatsch|actually|eigentlich|at|bei|raus|zu gross|too big|genug|enough|mistake|fehler|order|margin|leverage|hebel|half|haelfte)(?= )|[A-Z]\d)[^ ,]+){1,12}(?= (?:[.!] )*$)/,
      (hit, before: string) =>
        /^(?: (?:please|bitte|ok|so|and|und|then|just|den|die|das|my|the|can|you|kannst|du))* (?:pack|put|add|set|setz\w*|sell|verkauf\w*|buy|kauf\w*|close|schliess\w*|take|nimm|move|zieh\w*|leg\w*|mach\w*|get|hol\w*|long|short|cut|remove|cancel|storn\w*|loesch\w*|stop|stopp)/.test(
          before,
        )
          ? before
          : hit,
    );
  // "The btc and sol trades are up, bank them both".
  const pair = [...new Set(text.match(/ M\d+(?= )/g))];
  if (pair.length === 2 && !/ [NDCSXR]\d+ /.test(text) && !/ (?:not|dont|nicht|except|ausser|but not) /.test(text))
    text = text.replace(
      /^.* (?:bank|close|shut|sell|dump|cash out|schliess\w*|verkauf\w*|mach)(?: (?:them|both|the two|sie|die|bitte|mal))* (?:both|beide\w*|them both)(?: (?:zu|dicht|of them|trades|positions|now|please|bitte|jetzt))*(?= (?:[,.!] )*$)/,
      (hit) => (/ (?:longs?|shorts?|stops?|orders?|targets?) /.test(`${hit} `) ? hit : ` close${pair[0]} and${pair[1]}`),
    );
  // "Bei hype etwas weniger, sell mal 3 coins davon".
  if (pair.length === 1)
    text = text.replace(
      /^(?: (?![NDCSX]\d)[^ ]+)* (?:sell|verkauf\w*|close|nimm|take)(?: (?:mal|bitte|just|please|me))* ([ND]\d+|S\d+)( coins?| stueck)? (?:davon|of it|of them|of that|off it)(?: (?:raus|weg))?(?= (?:[,.!] )*$)/,
      (hit, n: string, unit: string | undefined) =>
        / (?:less|weniger|reduce|reduzier\w*|smaller|kleiner|exposure|too much|zu viel|trim|runter|down) /.test(hit)
          ? ` close ${n}${unit ?? ''} of my${pair[0]}`
          : hit,
    );
  // "Lock in half the bitcoin trade and put the stop at my buy in".
  text = text
    .replace(/ (?:lock in|secure|bank) (S\d+)(?: (?:of|the|my|off))* (M\d+)(?= )/, ' close $1 of my $2')
    .replace(/ (?:my|the) buy in(?= )(?! (?:on|at|for) [ND]\d)/g, ' entry');
  // "The tip was to go in at 140, but go long now for 250": the price before the "but" is gone.
  text = text.replace(
    /^((?: (?!M\d|but |aber |if |wenn |falls |when )[^ ]+){1,14}?)(?: ,)? (?:but|aber)(?: (?:now|jetzt|please|bitte|mal|go|geh|dann|lieber|doch))* (?=(?:[^ ]+ )*M\d+ )/,
    (hit, before: string) =>
      /^(?: [^ ]+)* (?:war|was|were|hatte|wollte|wanted|thought|considered|almost|fast|ueberlegt|gedacht|dachte|thinking|tipp|tip)(?: |$)/.test(
        before,
      ) && !/ (?:stop|stopp|sl|target|ziel|tp|leverage|hebel|not|nicht|dont) /.test(`${before} `)
        ? `${/ (?:go|geh) /.test(hit) ? ' go' : ''} `
        : hit,
  );
  // "Stop the bitcoin order": it is to go.
  text = text.replace(
    /^((?: (?:please|bitte|ok|so|can you))*) stop (?=(?:the |my )(?:M\d+ )?(?:order|bid|limit order|buy order|limit buy)(?: (?:on|for) M\d+)? )/,
    '$1 cancel ',
  );
  // "Close 80 percent of bitcoin, no, make that 50".
  text = text.replace(
    / C(\d+)((?: (?!C\d)[^ ]+){1,8}?)(?: ,)?((?: (?:actually|no|nee|nein|wait|warte|sorry|ach|oh|doch|lieber|rather))+)(?: ,)?((?: (?:make|that|it|just|only|nur|doch|lieber|mach|rather))*) N(\d+)(?= (?:[,.!] )*$)/,
    (hit, _c: string, between: string, _no: string, _make: string, n: string) => {
      const f = figures[Number(n)]!;
      return / [NDCSXR]\d+ /.test(`${between} `) ||
        f.v > 100n * ONE ||
        !/ (?:close|sell|take|cut|trim|verkauf\w*|schliess\w*|nimm|mach|reduce|reduzier\w*) /.test(text)
        ? hit
        : ` C${figures.push({ is: 'C', v: f.v, or: [] }) - 1}${between}`;
    },
  );
  // "Btc, eth: stop 5 percent".
  text = text.replace(
    /^((?: (?:M\d+|,|and|und|my|mein\w*|auf|on|bei|for))+) (?:: |, )?(stop|stopp|sl|target|ziel|tp)(?: (?:at|to|auf|bei|of|von))* (C\d+|entry)(?=(?: (?:each|jeweils|please|bitte|both|beide))*(?: [.!])* $)/,
    (hit, those: string, what: string, to: string) =>
      ((ms) =>
        ms.length > 1 ? ` ${ms.map((m) => `set the ${what.startsWith('s') ? 'stop' : 'target'} of ${m} to ${to}`).join(' and ')}` : hit)(
        those.match(/M\d+/g) ?? [],
      ),
  );
  // "Close sol when btc hits 50": what it waits for first.
  text = text.replace(
    /^((?: (?:ok|okay|so|please|bitte))*) (?:close|sell|dump|exit|schliess\w*|verkauf\w*|get out of)(?: (?:my|the|mein\w*|den|die))* (M\d+)(?: (?:trade|position|long|short))? ((?:if|when|once|as soon as|wenn|sobald|falls) (M\d+) (?:(?:hits|reaches|gets|goes|is|falls|drops|rises|climbs|breaks|to|at|below|under|above|over|bei|auf|unter|ueber|down|up) )+[NDC]\d+(?: (?:faellt|steigt|ist|geht|erreicht|kommt))?)(?=(?: [.!])* $)/,
    (hit, pre: string, a: string, when: string, b: string) =>
      a === b || given.coins[Number(a.slice(1))]?.ms[0]?.base === given.coins[Number(b.slice(1))]?.ms[0]?.base
        ? hit
        : `${pre} ${when} , close my ${a}`,
  );
  // "Once btc hits 52 i'm out", "sobald eth bei 1700 ist bin ich raus".
  text = text.replace(
    / (?:if|when|once|as soon as|the moment|wenn|sobald|falls) (M\d+) ((?:(?:hits|reaches|gets|goes|is|touches|falls|drops|rises|climbs|to|at|bei|auf|down|up|back) )+)([ND]\d+)(?: (?:ist|steht|geht|faellt|steigt|kommt|hat|erreicht))?(?: ,)?(?: (?:then|dann))? (?:im out|i am out|im gone|i want out|i want to be out|get me out|bin ich (?:raus|weg|draussen)|will ich raus|ich bin raus)(?=(?: (?:please|bitte|of it|da|dann))*(?: [.!])* $)/,
    ' close my $1 at $3',
  );
  // "Alles außer btc und eth verkaufen".
  text = text.replace(
    / (?:alles|everything|all|alle(?: trades| positionen)?) (?:ausser|bis auf|except(?: for)?|but) ((?:(?:the|my|den|die|das|mein\w*) )*M\d+(?: (?:,|and|und|&) (?:(?:the|my|den|die|das|mein\w*) )*M\d+)*) (?:verkaufen|schliessen|zumachen|dichtmachen|zu|dicht|raus|weg|loswerden|abstossen)(?= )/,
    ' close everything except $1',
  );
  // "Bail on eth if it hits 1500", "kick me out of eth at 1500".
  text = text.replace(
    / (?:bail(?: out)? (?:on|of)|(?:bounce|kick|throw|pull|yank|boot|wirf|schmeiss) (?:me|mich) (?:out of|aus))(?: (?:my|the|dem|der|meinem))* (M\d+)(?= (?:if|when|once|as soon as|at|wenn|sobald|falls|bei) )/,
    ' close $1',
  );
  // "Could you maybe sell half my btc", "would you mind closing eth": asked politely, and meant.
  text = text
    .replace(
      /^((?: (?:hey|hi|hello|ok|okay|so|please|bitte|hallo|,))* (?:can|could|would|kannst|koenntest|wuerdest|koennten|koennen) (?:you|du|sie|we|wir)(?: (?:please|bitte|mir|mal))*) (?:maybe|perhaps|possibly|vielleicht|eventuell|vllt)(?= )/,
      '$1',
    )
    .replace(
      /^((?: (?:hey|hi|hello|ok|okay|so|please|hallo|,))*) (?:would|do) you mind (closing|selling|buying|cancell?ing|moving|putting|setting|taking|shorting|longing|opening|flipping|reversing|removing|adding|getting)(?= )/,
      (_hit, pre: string, verb: string) =>
        `${pre} ${{ putting: 'put', setting: 'set', getting: 'get', cancelling: 'cancel', canceling: 'cancel', closing: 'close', taking: 'take', moving: 'move', removing: 'remove', reversing: 'reverse', flipping: 'flip' }[verb] ?? verb.slice(0, -3)}`,
    )
    .replace(
      /^((?: (?:hey|hi|hello|ok|okay|so|hallo|,))*) (?:is it|would it be|ist es|waere es) (?:possible|ok|moeglich)(?: (?:for you|for me))? to (?=(?:buy|sell|close|long|short|cancel|set|put|move|open|flip) )(?=.* [NDSC]\d+ )/,
      '$1 please ',
    );
  // "Only keep the winners", "nur die gewinner behalten".
  text = text.replace(
    /^((?: (?:ok|okay|so|please|bitte|i want to|i wanna|ich will|ich moechte|lets))*) (?:(?:only|just) keep|keep only|keep just|behalte?n? nur|nur)(?: (?:the|my|die|meine))* (winners|winning ones|winning trades|green ones|gewinner|losers|verlierer|longs|shorts)(?: (?:open|behalten|halten|offen lassen|laufen lassen|running|on))*(?=(?: (?:please|bitte))*(?: [.!])* $)/,
    (hit, pre: string, what: string) =>
      / (?:keep|behalten|halten|lassen) /.test(`${hit} `)
        ? `${pre} close all ${/^(?:win|green|gew)/.test(what) ? 'my losing trades' : /^(?:los|verl)/.test(what) ? 'my winning trades' : what === 'longs' ? 'shorts' : 'longs'}`
        : hit,
  );
  // "Don't let btc go below 47 without selling".
  text = text.replace(
    / (?:dont|do not|never|nicht)(?: let)?(?: (?:my|the))* (M\d+)(?: (?:trade|long|short|position))* (?:go|fall|drop|get|sink|slip|rise|climb|run)(?: (?:back|any))* (?:below|under|beneath|above|over|past|lower than|higher than) ([ND]\d+)(?: (?:without (?:selling|closing|getting out|getting me out)(?: it| me)?))?(?=(?: (?:please))*(?: [.!])* $)/,
    ' set the stop of $1 to $2',
  );
  // "When we see 52", "wenn wir 52 sehen".
  text = text
    .replace(
      / (wenn|sobald|falls) (?:wir|ich|er|es|sie) (?:die |mal |wieder |erst )*([ND]\d+) (?:sehen|sehe|sieht|haben|hat)(?= )/g,
      ' $1 es $2 erreicht',
    )
    .replace(/ (when|if|once|as soon as) (?:we|i|you) see (?:it (?:at|hit|reach) )?([ND]\d+)(?= )/g, ' $1 it hits $2');
  // "Cut the leverage to 3x on bitcoin."
  text = text.replace(
    / (?:cut|bring|drop|lower|reduce|turn|set|put|raise|take|get|push|dial|change|move|increase|senk\w*|setz\w*|stell\w*|mach\w*|dreh\w*|reduzier\w*|fahr\w*|erhoeh\w*|aender\w*)(?: (?:the|my|den|mein\w*|bitte|mal))* (?:leverage|hebel|lever)(?: (?:down|up|back|runter|hoch|rauf|bitte|mal|wieder))* (?:to|auf|at) (X\d+)(?: (?:runter|hoch|rauf))? (?:on|for|bei|beim|auf|fuer|of)(?: (?:the|my|den|dem|der|mein\w*))* (M\d+)(?= )/g,
    ' set the leverage of $2 to $1',
  );
  // "Make that 2x on my hype long, 5 is too much for me."
  if (/ X\d+ /.test(text))
    text = text.replace(
      /(?: ,| \.)? [NX]\d+(?: (?:hebel|leverage|x))? (?:is|ist|are|sind|waere|was|war|feels|seems)(?: (?:mir|me|just|einfach|doch|etwas|bisschen|ein bisschen|a bit|a little|way|viel))* (?:too much|too high|too hot|too risky|too spicy|zu viel|zu hoch|zu heiss|zu riskant|zu krass)(?: (?:for me|for my taste|fuer mich))?(?= (?:[,.!?]|$))/,
      (hit, at: number, whole: string) =>
        / X\d+ /.test(whole.slice(0, at + 1)) && / X\d+ /.test(whole.slice(at + hit.length)) ? ' no' : '',
    );
  // "200 going in on gold, not 200 at risk."
  text = text.replace(
    /(?: ,)?(?: (?:and|und|but|aber))? (?:not|nicht|no|kein|keine) [NDC]\d+(?: (?:dollars?|bucks|of|at|als|an|as|in))* (?:risk|risiko|verlust|loss)(?= (?:[,.!?]|$))/,
    '',
  );
  // "Solana bei 55 schließen, ach nee doch lieber sofort."
  text = text.replace(
    / (?:at|bei|auf|ab|for|fuer) [ND]\d+((?: [a-z]+){0,3})(?: ,| \.)?(?: (?:ach|nee|nein|no|nah|doch|lieber|actually|wait|warte|or|oder|rather|better|besser|just|make it|do it|mach|hmm|eigentlich|gleich|scratch that|einfach|,))* (?:nee|nein|no|nah|actually|wait|warte|doch|lieber|rather|scratch that|better|besser)(?: (?:doch|lieber|just|make it|do it|mach|gleich|einfach|,|rather|better|besser|do|it|das|es|then|dann))* (?:sofort|jetzt|jetzt gleich|gleich|now|right now|right away|straight away|immediately|at market|market|zum markt|direkt)(?=(?: (?:bitte|please|zu|raus|verkaufen|schliessen|kaufen))?(?: [.!])* $)/,
    '$1',
  );
  // "BTC buy at 45k can go, cheers."
  text = text.replace(
    /^ ((?:(?:the|my|die|der|das|mein\w*|that|ok|also) )*)((?:M\d+ )?(?:buy|order|bid|kauf|limit|kauforder|limitorder|bestellung|limit order|buy order)(?: (?:on|for|auf|fuer|bei|von) M\d+)?(?: (?:at|bei|fuer|for|auf|von) [ND]\d+)?(?: (?:on|for|auf|fuer|bei|von) M\d+)?) (?:can|kann|darf|may|should|soll)(?: (?:be|jetzt|now|auch|ruhig|wieder|bitte))* (?:go|weg|raus|gehen|cancell?ed|geloescht werden|storniert werden|gestrichen werden|away)(?= )/,
    ' cancel my $2',
  );
  // "Sag Bescheid, ich will da vielleicht raus": what they may do then is no order.
  if (/ (?:alert|tell me|ping|notify|bescheid|melde?|benachrichtig\w*|let me know|heads up|remind|shout) /.test(text))
    text = text.replace(
      / (?:,|\.|weil|because|cause|cos|dann)(?: dann)? (?:i|ich|da|then|dann|id|im|ill)(?: [a-z]+){0,5} (?:vielleicht|maybe|might|eventuell|evtl|may|moeglicherweise|perhaps|probably|wahrscheinlich)(?: [a-z]+){0,5}(?=(?: [.!])* $)/,
      '',
    );
  text = text.replace(
    / (heads up|alert|alarm|ping|bescheid|nudge|shout|warning)( (?:on|for|in|bei|auf|von|of|fuer) M\d+)(?: (?:at|a|bei|ab|if|wenn))* (C\d+)(?: moves?)? (either way|in either direction|both ways|up or down|in beide richtungen|egal in welche richtung|hoch oder runter|rauf oder runter)(?= )/,
    ' $1 $3 $4$2',
  );
  text = text.replace(
    / (?:heads up|alert|alarm|ping|bescheid|nudge|shout|call|warning)(?: (?:me|mir|when|if|wenn|for|at|a|bei|ab|once|it moves|by|with))* (C\d+)(?: (?:move|moves))? (?:either way|in either direction|both ways|up or down|in beide richtungen|egal in welche richtung|hoch oder runter|rauf oder runter)((?: (?:on|for|in|bei|auf|von|of|fuer) M\d+)?)(?= )/,
    ' alert$2 if it rises $1 or falls $1',
  );
  // "Ditch the eth long and go short instead", "mach bei sol den sack zu und geh direkt long statt short".
  text = text.replace(
    /^((?: [a-z,]+){0,3}?) (?:ditch|close|dump|drop|kill|exit|sell|get out of|get me out of|end|mach\w*|schliess\w*|beend\w*|raus aus|weg mit)(?: (?:the|my|bei|den|dem|die|das|mein\w*|bitte|mal|mir))* (M\d+)(?: (long|short))?(?: (?:trade|position|den sack|zu|dicht|weg|off|out))* (?:and|und|then|dann|,)(?: (?:and|und|then|dann|direkt|gleich|straight|right|just))* (?:go|geh|gehe|flip|switch|dreh|turn)(?: (?:it|ihn|sofort|direkt|gleich|to|auf|then|dann|straight|me|full|mal))* (long|short)(?: (?:instead|statt (?:long|short)|stattdessen|dafuer|there|da|on it|rein|not (?:long|short)|bitte|please|now|jetzt))*(?=(?: [.!])* $)/,
    (hit, before: string, m: string, was: string | undefined, to: string) => (was === to ? hit : `${before} flip my ${m} to ${to}`),
  );
  // "Sicher die laufende bitcoin position bei 48.500 ab."
  text = text.replace(
    / (?:sicher\w*)(?: (?:mir|bitte|mal|den|die|das|dem|mein\w*|laufende\w*|offene\w*|bestehende\w*))* (M\d+)(?: (?:trade|position|posi|long|short))* (?:bei|auf|mit stopp? bei) ([ND]\d+) ab(?= )/,
    ' set the stop of $1 to $2',
  );
  // "Wenn gold 2 prozent steigt oder fällt", "moves up or down 2 percent".
  text = text
    .replace(
      / (C\d+) (?:steigt|hochgeht|hoch|rauf|up|higher|rises|raufgeht)(?: (?:geht))? (?:oder|or|und|and) (?:faellt|runtergeht|runter|down|lower|falls|sinkt)(?: (?:geht))?(?= )/,
      ' rises $1 or falls $1',
    )
    .replace(
      / (C\d+) (?:faellt|runtergeht|runter|down|lower|falls|sinkt)(?: (?:geht))? (?:oder|or|und|and) (?:steigt|hochgeht|hoch|rauf|up|higher|rises|raufgeht)(?: (?:geht))?(?= )/,
      ' rises $1 or falls $1',
    )
    .replace(
      / (?:rises|steigt|goes up|moves up) (?:or|oder) (?:falls|faellt|goes down|down|drops)(?: (?:by|um|about|etwa))* (C\d+)(?= )/,
      ' rises $1 or falls $1',
    );
  text = text.replace(
    / (?:bounces?|rebounds?|recovers?|spikes?|pops|pop up|jumps?)(?= (?:(?:by|to|another|back to|up|about) )*[CDN]\d+ )/g,
    ' rises',
  );
  // "Close my btc and then go short with 100": the same market.
  {
    const only1 = [...new Set(text.match(/ M\d+(?= )/g) ?? [])];
    if (only1.length === 1)
      text = text.replace(
        /^(.* (?:close|closen|schliess\w*|sell|zu|zumachen|exit|raus|dump|kill|dicht)(?: .*)? (?:and|und|then|dann|,|\.)(?: (?:and|und|then|dann|go|geh|gehe|wieder|direkt|instead|stattdessen|open|a|einen|nen|gleich|danach|after that|please|bitte))* (?:long|short))(?: (?:gehen|geh|machen|again|wieder|trade))? (with|mit|for|fuer) ([ND]\d+)(?= )/,
        (hit, before: string, prep: string, fig: string) =>
          before.includes(only1[0]!.trim()) ? `${before}${only1[0]!} ${prep} ${fig}` : hit,
      );
  }
  // "Sol sieht gut aus, nimm 100": some of it, and nothing is taken out.
  if (!/ (?:raus|weg|runter|ab|davon|from|off|out|gewinn|profit|short\w*|hebel|leverage|margin) /.test(text))
    if ((text.match(/ [NDCS]\d+(?= )/g) ?? []).length === 1 && !/ (?:stop|stopp|sl|target|ziel|tp|hebel|leverage|order|limit) /.test(text))
      text = text.replace(
        / (?:da )?(?:nimm|nehm|nehme)(?: (?:mal|mir|ich|bitte|doch|da|einfach))* [ND](\d+)(?=(?: (?:dollars?|bitte|davon))*(?: [.!])* $)/,
        (_hit, n: string) => ` kauf fuer D${figures.push({ ...figures[Number(n)]!, is: 'D' }) - 1}`,
      );
  // "Put half of my money in btc and half in eth", "I want in on nvidia with 100".
  text = text
    .replace(
      /^((?: (?:please|bitte|i want to|ich will|just|mal|ok|so|can you|kannst du))*) (?:put|invest|stick|steck\w*|pack\w*|leg\w*|split|teil\w*|use|nimm)? ?(?:the |die )?(S\d+|C\d+)(?: (?:of|von|vom))?(?: (?:my|mein\w*|the|all|das|dem))* (?:money|cash|balance|account|funds|geld|guthaben|konto|kohle|capital|kapital|free money|freien? geld\w*)(?: (?:in|into|on|auf|to|zu))+ (M\d+)(?: (?:,|and|und|then|dann))+(?: (?:the|die|another|other|andere\w*|den))*(?: (S\d+|C\d+|half|haelfte|rest))(?: (?:half|haelfte|of it|davon))?(?: (?:in|into|on|auf|to|zu))+ (M\d+)(?=(?: (?:please|bitte|rein))*(?: [.!])* $)/,
      (hit, pre: string, a: string, m: string, b: string, n: string) => {
        const share = (w: string): bigint | null =>
            w.startsWith('S') ? figures[Number(w.slice(1))]!.v * 100n : w.startsWith('C') ? figures[Number(w.slice(1))]!.v : null,
          x = share(a)!,
          y = b === 'rest' ? 100n * ONE - x : (share(b) ?? 100n * ONE - x);
        if (x <= 0n || y <= 0n || x + y > 100n * ONE) return hit;
        return `${pre} buy ${m} with C${figures.push({ is: 'C', v: x, or: [] }) - 1} of my free money and buy ${n} with C${figures.push({ is: 'C', v: y, or: [] }) - 1} of my free money`;
      },
    )
    .replace(/ (?:i )?(?:want|wanna|like|let me|get me)(?: (?:to )?(?:be|get))? in on (?:some |the )?(M\d+)(?= )/, ' buy $1');
  // "Wait for 48 then buy 100 of btc".
  text = text.replace(
    / (?:wait|warte)(?: (?:for|until|till|bis|auf|it|its|its at|hits|is|at|es|er|bei|drops to|gets to|the price))* ([ND]\d+)(?: (?:ist|erreicht|steht))?(?: (?:,|then|and|and then|dann|und|und dann))+ (?=(?:buy|long|short|sell|kauf\w*|close|get|grab) )/,
    ' when it hits $1 , ',
  );
  // "Top up my btc with 100".
  text = text.replace(
    / top (?:up )?(?:(?:the|my) )*(M\d+)((?: (?:trade|position|long|short|bag))*)(?: up)? (?:with|by|for) (?:another |a |an )?([ND]\d+)(?= )(?! (?:margin|collateral|of margin))/,
    ' add $3 to my $1$2',
  );
  // "300 dollar in eth umrechnen": what it comes to, and nothing is bought.
  text = text.replace(
    /^((?: (?:kannst du|bitte|mal|mir|please|can you))*(?: (?:rechne?|convert|calculate|berechne))?(?: (?:mir|mal|bitte|das))*) ([ND]\d+(?: (?:dollars?|coins?))?) (in|to|into|nach) (M\d+)(?: (?:umrechnen|um|umgerechnet|ausrechnen|umwandeln in dollar))(?= )/,
    ' how much is $2 in $4',
  );
  // "Sharp eth 50", "log btc with 100": what was heard or typed for "short" and "long".
  text = text.replace(
    /^((?: (?:please|bitte|ok|okay|so|and|und))*) (sharp|shot|shoot|shore|sort|shirt|chort|schort|shord|shorr|log|lon|lung|lone|lang|lange|lungs|lawn|logn|lng)(?= (?:(?:some|the|a|an|on|auf) )?M\d+ )(?!.* (?:short|long|buy|kauf\w*) )/,
    (hit, pre: string, w: string, at: number, whole: string) =>
      / [NDC]\d+ /.test(whole) || w.startsWith('sh') ? `${pre} ${/^(?:s|c)/.test(w) ? 'short' : 'long'}` : hit,
  );
  // "Drop 100 on eth": put on it, and no price that drops.
  text = text.replace(
    /( (?:^|and|und|then|dann|,|please|bitte|just|to|you|lets|gonna|ill|me)|^) drop (?:me )?(?:a |an |another |about |around |some |maybe )*([ND]\d+)((?: (?:dollars?|bucks|usd|more))*) (?:on|onto|into|in|at)(?: (?:the|some))* (M\d+)(?= )/g,
    (_hit, before: string, fig: string, _more: string, m: string) => `${before} put ${fig} on ${m}`,
  );
  // "5 auf doge", "put 50 on sol": what is put on something is money.
  if (
    !/ (?:coins?|stueck|shares?|tokens|units|stk|contracts?|kontrakte?|lots?|stop|stopp|sl|target|tp|ziel|alert|tell|leverage|hebel|margin|times|mal) /.test(
      text,
    )
  )
    text = text.replace(
      /(^| (?:put|stick|chuck|throw|bet|place|lay|slap|leg|lege|pack|packe|hau|steck|stecke|knall|baller|schmeiss|tu|and|und|,|another|noch|nochmal|nen|einen?|long|short|for|fuer|with|mit)(?: (?:me|mir|mal|bitte|please|noch|another|about|etwa|so|a|an|nen))*) N(\d+) (on|onto|auf)(?= (?:(?:the|den|die|das|my|mein\w*) )?M\d+ )/g,
      (hit, before: string, n: string, on: string) =>
        figures[Number(n)]!.or.length ||
        figures[Number(n)]!.v < ONE ||
        (/ (?:stops|target\w*|profits?|happy|zufrieden|gewinn\w*|ziele|limits?|orders?) /.test(text) &&
          !/ (?:long|short|buy|kauf\w*) /.test(text)) ||
        (/ (?:long|short|for|fuer|with|mit)$/.test(before) && figures[Number(n)]!.v < 10n * ONE)
          ? hit
          : `${before} D${figures.push({ ...figures[Number(n)]!, is: 'D' }) - 1} ${on}`,
    );
  // "Get flat", "glatt stellen": out of everything.
  text = text.replace(
    /^(?: (?:ok|okay|please|bitte|just|lets|i want to|i wanna|ich will|ich moechte|alles|mal|,))* (?:(?:get|go|be) (?:me )?(?:completely |totally )?flat|flatten(?: (?:everything|all|it all|my book))?|glatt ?stellen|glattstellen|stell(?: (?:mich|alles))* glatt|(?:mach|geh) (?:mich )?(?:ganz |komplett )?flat)(?=(?: (?:now|jetzt|please|bitte|everywhere|ueberall|across the board))*(?: [.!])* $)/,
    ' close everything',
  );
  // "Take 50 from hype and put it into eth."
  text = text.replace(
    /^((?: (?:please|bitte|can you|kannst du|just|mal|ok))*) (?:take|move|shift|pull|get|sell|close|cash out|nimm|zieh|hol|schieb|verkauf\w*|schliess\w*)(?: (?:me|mir|mal|bitte|about|the|fuer))* ([ND])(\d+)(?: (?:dollars?|bucks|worth))* (?:from|out of|off|of|aus|von|vom)(?: (?:my|the|dem|der|den|mein\w*))* (M\d+)(?: (?:long|short|trade|position|raus|weg))*(?: (?:,|and|und|then|dann))* (?:(?:put|stick|throw|move|pack|steck|tu|leg|buy|kauf|use)(?: (?:it|that|them|es|das|sie|damit|mir|dafuer))* )?(?:in|into|to|onto|on|auf|zu|rein in)(?: (?:my|the|dem|den|die|das|mein\w*))* (M\d+)(?=(?: (?:rein|please|bitte|instead|dafuer))*(?: [.!])* $)/,
    (_hit, pre: string, _is: string, n: string, a: string, b: string) =>
      `${pre} close D${figures.push({ ...figures[Number(n)]!, is: 'D' }) - 1} of my ${a} and buy D${figures.push({ ...figures[Number(n)]!, is: 'D' }) - 1} of ${b}`,
  );
  text = text.replace(
    /^((?: (?:please|bitte|can you|kannst du|just|mal|ok))*) (?:take|sell|close|verkauf\w*|schliess\w*)(?: (?:me|mir|mal|bitte|about|the|fuer))* ([ND])(\d+)(?: (?:dollars?|bucks|worth))* (?:from|out of|off|of|aus|von|vom)(?: (?:my|the|dem|der|den|mein\w*))* (M\d+)(?: (?:,|and|und|then|dann))+ (?:buy|get|kauf\w*|hol\w*)(?: (?:me|mir|some|damit|dafuer|davon|with it))* (M\d+)(?: (?:with|for|mit|from) (?:it|that|them|the money|dem geld)| damit| dafuer| davon)?(?=(?: [.!])* $)/,
    (_hit, pre: string, _is: string, n: string, a: string, b: string) =>
      `${pre} close D${figures.push({ ...figures[Number(n)]!, is: 'D' }) - 1} of my ${a} and buy D${figures.push({ ...figures[Number(n)]!, is: 'D' }) - 1} of ${b}`,
  );
  // "I was thinking maybe we could go long on eth with 200 and stop it at 1500": all of it is said.
  if (
    / M\d+ /.test(text) &&
    / [NDSX]\d+ /.test(text) &&
    !/ (?:but|aber|or|oder|later|some point|irgendwann|tomorrow|morgen|yesterday|gestern|instead|doch|unsure|not sure|unsicher|confused|dont|nicht|decided|if i should|ob ich) /.test(
      text,
    )
  )
    text = text.replace(
      /^((?: (?:ok|okay|so|also|hey|well|yeah|right|um|uh|aehm|aeh|hmm|hi|and|und|,))*) (?:(?:i was|i am|im|ive been|i have been|was|been|ich hab mir|ich habe mir|hab mir|ich dachte|ich dachte mir|ich hab)) (?:just |so |mir )?(?:thinking|wondering|ueberlegt|gedacht)?(?: (?:maybe|perhaps|about|of|that|dass|,|like|vielleicht|if))* (?:we|i|you|ich|wir|du) (?:could|should|might|can|koennten?|koennt|kann|sollte)(?: (?:maybe|perhaps|just|like|vielleicht|mal|uh|um|uhm|aeh|aehm|hmm|you know|,))* (?=(?:go|buy|long|short|put|get|grab|open|set|stick|sell|close|take|kaufen|M\d+|mit|fuer|auf|bei|nen|einen|long|short) )/,
      '$1 please ',
    );
  // "Cancel the bitcoin buy, hab's mir anders überlegt": the reason, and nothing more to do.
  text = text.replace(
    /^((?: (?:ok|okay|please|bitte))* (?:cancel|canceln?|storniere?|stornier|loesche?|delete|kill)(?: (?!and |und |but |aber |or |oder )[^ ,.!?]+){1,6})(?: [,.])? (?:(?:i|ich|ive|i have) )?(?:changed my mind|habe?s? (?:es )?mir (?:jetzt |doch |gerade )?anders ueberlegt)(?=(?: [.!])* $)/,
    '$1',
  );
  // "If it falls under 47k sell what i have": of the one market that is named.
  {
    const named1 = [...new Set(text.match(/ M\d+(?= )/g) ?? [])];
    if (named1.length === 1)
      text = text.replace(
        / (sell|close|dump|verkauf\w*|schliess\w*) (?:all of |all |everything )?(?:what|whatever|everything|all|was|alles was)(?: (?:that|of it))? (?:i have|i ve got|ive got|i got|i own|i hold|ich hab|ich habe|ich halte|da ist)(?: (?:of it|left|davon|noch))?(?= (?:[,.!?]|$|and|und))/,
        ` $1 my${named1[0]!}`,
      );
  }
  // "I don't want to be in hype anymore", "ich will mit sol nichts mehr zu tun haben", "no more hype for me".
  text = text
    .replace(
      /^((?: (?:ok|okay|so|and|und|hey|ach|also|well|honestly|ehrlich|nah|nee|sorry|,))*) (?:i |ich |id |im )?(?:(?:dont|do not|no longer) (?:want|wanna|need)(?: to)? (?:be |stay |hold |have |own )?(?:in |any |long |short |my )*(M\d+)(?: (?:trade|position|long|short))*(?: (?:any ?more|any longer|no more))|(?:no longer) (?:want|wanna)(?: to)? (?:be |stay |hold |have |own )?(?:in |any |long |short |my )*(M\d+)(?: (?:trade|position|long|short))*|(?:want|will)(?: to have)? nothing (?:more )?to do with (?:my )?(M\d+)(?: (?:trade|position|long|short|any ?more|any longer))*|(?:am )?(?:done|finished|through) with (?:my )?(M\d+)(?: (?:trade|position|long|short|now|for good))*|(?:will|moechte|wuerde|mag) (?:in |bei |mit |mein\w* |den |das |die |dem )*(M\d+)(?: (?:trade|position|long|short))* (?:nicht|nichts|nimmer)(?: mehr)?(?: (?:sein|haben|halten|drin sein|dabei sein|drinbleiben|zu tun haben))+|(?:will|moechte|mag|wuerde) (?:nicht|nichts|nimmer) mehr (?:in |bei |mit |mein\w* |den |das |die |dem |long |short )*(M\d+)(?: (?:trade|position|long|short))*(?: (?:sein|haben|halten|drin sein|dabei sein|drinbleiben|zu tun haben))+)(?=(?: (?:at all|please|bitte|now|jetzt|bro|mate|man|thanks|danke))*(?: [.!])* $)/,
      (_hit, before: string, ...ms: (string | undefined)[]) => `${before} close my ${ms.slice(0, 6).find((m) => m)!} trade`,
    )
    .replace(/^ no more (M\d+) for me(?=(?: (?:please|now|thanks))*(?: [.!])* $)/, ' close my $1 trade');
  text = unkept(text);
  // "300 out of btc and 200 out of eth, no, swap those": each takes the other's place.
  const back = SWAPPED.exec(text);
  if (back && !(/ long\w* /.test(text) && / short\w* /.test(text))) {
    const said = `${text.slice(0, back.index)} `,
      sums = [...said.matchAll(/ ([A-LN-Z]\d+)(?= )/g)],
      names = new Set([...said.matchAll(/ (M\d+)(?= )/g)].map((m) => m[1]!));
    if (sums.length === 2 && names.size === 2 && sums[0]![1]![0] === sums[1]![1]![0]) {
      const [a, b] = [sums[0]![1]!, sums[1]![1]!];
      text = said.replace(/ [A-LN-Z]\d+(?= )/g, (hit) => (hit === ` ${a}` ? ` ${b}` : ` ${a}`));
    }
  }
  return { ...given, text, figures };
}
/** Two amounts that change places, and it wasn't clear which. */
export const swapped = (text: string): boolean =>
  (text.match(/ [A-LN-Z]\d+(?= )/g) ?? []).length > 1 &&
  (text.match(/ M\d+(?= )/g) ?? []).length > 1 &&
  !/ flip /.test(text) &&
  SWAPPED.test(text);

const SMALL = new Set(
    'the a an of for with at in on to by my your his her its our their this that it is are and or i im me we you so then too also der die das den dem des ein eine einen einem einer von mit bei fuer im am zu zum zur auf an und oder ich mir mich du er sie es wir ist sind mein meine meinen dein sein ihr auch dann'.split(
      ' ',
    ),
  ),
  /** Words that could belong to the trade or change what was said before. */
  TRADES = patterned(
    ' (?:buy|sell|long|short|close|open|order|bid|stop\\w*|stopp\\w*|target\\w*|ziel\\w*|tp|sl|limit|leverage|\\w*hebel\\w*|margin|marge|cancel|storn\\w*|loesch\\w*|flip|turn|dreh\\w*|raise|lower|move|set|setz\\w*|put|add|get|take|cut|reduce\\w*|reduzier\\w*|trim|hal[fv]\\w*|haelfte|halb\\w*|quarter\\w*|viertel\\w*|third|drittel|everything|every|each|all|alles|alle\\w*|both|beid\\w*|jeweils|jede\\w*|rest|remaining|remainder|same|gleich\\w*|risk\\w*|risiko|riskier\\w*|profit\\w*|loss\\w*|gewinn\\w*|verlust\\w*|verlier\\w*|lose|entry|einstand|einstieg\\w*|break|breakeven|market|markt|price|preis\\w*|kurs\\w*|spot|coins?|stueck|worth|free|frei\\w*|cash|available|balance|alert|alarm|ping|tell|know|notify|bescheid|melde?|sag|kauf\\w*|verkauf\\w*|schliess\\w*|hol\\w*|nimm|nehm\\w*|pack\\w*|steck\\w*|leg|lege\\w*|zieh\\w*|verschieb\\w*|erhoeh\\w*|senk\\w*|raus|rein|out|into|in to|no|not|dont|doesnt|didnt|nicht\\w*|kein\\w*|nee|nein|noe|wait|warte|actually|sorry|make|mach\\w*|lieber|instead|statt|anstatt|sondern|only|nur|but|aber|if|wenns?|whens?|whenever|that|stock|token|aktie|fall|sobald|falls|once|unless|until|till|bis|leave|lass\\w*|keep|behalt\\w*|doch|rather|mean|meine ich|meinte|scratch|forget|vergiss|never|nie|up|down|hoch|runter|minus|plus|above|below|over|under|ueber|unter|times|mal|fach|x|double\\w*|triple\\w*|doppel\\w*|verdopp\\w*|more|mehr|less|weniger|another|noch|extra|total|insgesamt|say|says|said|sagt|sagte|meint|told|thinks|glaubt|will|want|wants|moechte\\w*|would|wuerd\\w*|need|brauch\\w*|please|bitte|both|one|ones|instead|please|and out|zurueck|back) ',
  );
/** The wish without remarks that have nothing to do with it: "my car takes 60 litres so I feel it at the pump". Null: there are none. */
export function without(text: string): string | null {
  const parts = text
    .trim()
    .split(/ (?=[,.!?;:](?: |$))/)
    .map((x) => x.trim());
  if (parts.length < 2) return null;
  const idle = parts.map((x) => {
    const said = ` ${x.replace(/^[,.!?;:] ?/, '')} `,
      words = said.trim().split(' ');
    return (
      !/ M\d+ /.test(said) &&
      !/^ (?:(?:and|und|for|with|fuer|mit|at|bei|by|um|nem|einem|a|an|in|on|auf|about|etwa) )+[A-Z]\d+ /.test(said) &&
      !TRADES.test(said) &&
      words.filter((w) => /^[a-z]/.test(w) && !SMALL.has(w)).length >= 2 &&
      words.length >= 3
    );
  });
  if (!idle.some(Boolean) || idle.every(Boolean)) return null;
  const left = parts
    .filter((_, i) => !idle[i])
    .join(' ')
    .replace(/^[,.!?;:] /, '');
  return ` ${left} `;
}
