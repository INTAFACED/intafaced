/**
 * What nothing here can do, so that no reader offers something else for it: an order at a time of its own ("close my trades at 5pm"), and a stop that goes
 * along with the price. Doing it at once, or with a stop that stands still, isn't what was said.
 */
import { patterned } from './patterns';
/** "Tomorrow", "um 17 Uhr", "in an hour", "once the market opens": a time that is still to come. */
const DAY = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)',
  SPAN = '(?:minutes?|hours?|days?|weeks?|months?|minuten?|stunden?|stuendchen|tage?n?|wochen?|monate?n?)',
  TIMES = patterned(
    ` (?:(?:tomorrow|tmrw|tmr|uebermorgen|morgen|tonight|midnight|mitternacht|noon|nachher|spaeter|later|afterwards)|heute (?:abend|nacht|nachmittag|mittag)|this (?:evening|afternoon|weekend)|(?:next|naechste\\w*|coming|kommende\\w*) (?:week|month|year|weekend|woche|monat|jahr|wochenende|${DAY})|(?:on|am) (?:the )?(?:next |naechsten )?(?:${DAY}|weekend|wochenende|monatsende)|(?:at|um|gegen|around|ab|kurz nach|after|nach) (?:about |around |ca |etwa )?T\\d+(?! (?:chart|candle|low|high|kerze|tief|hoch))|in (?:the next |den naechsten |about |around |etwa |ca |so )?(?:T\\d+|(?:an?|one|two|three|half an?|S\\d+ (?:an?|einer)|N\\d+|a couple(?: of)?|a few|some|einer?|ner|zwei|drei|ein paar|paar|wenigen) ${SPAN})|(?:in the|am) (?:morning|evening|afternoon|vormittag|nachmittag|abend)|first thing|end of (?:the )?(?:day|week|month)|(?:at|zu[mr]?|bei) (?:the |der )?(?:open|opening|opening bell|closing bell|market open|market close|boerseneroeffnung|eroeffnung|handelsstart|handelsschluss|boersenschluss)(?! (?:trade|position|order|one|price))|(?:when|once|as soon as|after|wenn|sobald|nachdem) (?:the |us |new york |die |der |us )*(?:markets?|stock market|exchange|wall street|nyse|boersen?|maerkte|markt) (?:opens?|is open|closes?|starts?|aufmacht|oeffnet|oeffnen|auf ist|offen ist|offen hat|zumacht|schliesst))(?= )`,
  ),
  WAITING = patterned(
    ` (?:wait|warte|hold on|hold off) (?:(?:for|noch|about|another|bitte|mal|just) )*(?:an?|one|ein\\w*|T\\d+|N\\d+|S\\d+(?: an?)?|until|bis|a couple(?: of)?|a few|zwei|two) (?:${SPAN}|T\\d+|tomorrow|morgen|tonight|heute abend|${DAY}|later|and then)`,
  ),
  /** No plan: "for tomorrow", "bis morgen". */
  NO_PLAN =
    / (?:fuer|for|vor|before|by|bis|seit|since|until|till|see you|talk|speak|guten|good|heute|sooner or|jetzt oder|now or|now not|lieber jetzt als noch|als|than|ever|not|nicht) $/,
  DOING_IT =
    / (?:close|closed|sell|buy|long|short|open|exit|flip|dump|put|get|grab|cancel|set|move|take|cut|trim|add|kauf|kaufe|kaufen|kaufst|verkauf|verkaufe|verkaufen|schliess|schliesse|schliessen|mach|mache|zumachen|machst|zu|raus|dicht|hol|hole|nimm|dreh|drehe|drehen|storniere|setz|setze|leg|pack|out|off|bet) /,
  /** What somebody does or has to do at that time. */
  LIFE_THEN =
    / (?:wollte?|wanted|was going|theres|there is|coming|comes|ist es|zu spaet|too late|im|ive|ill|we|wir|he|she|they|der|die|das|bin|hab|habe|hatte|muss|fahr|fahre|flieg|fliege|komm|komme|brauch|brauche|arbeit\w*|sitz\w*|schlaf\w*|laden|gate|bus|train|zug|flug|flight|meeting|termin|schicht|shift|kino|store|bank|school|schule|uni|work|feierabend|bed|bett|wedding|hochzeit|rent|miete|sein|weg|unterwegs|urlaub|holiday|back|wieder da|weiter|schau\w*|check|checking|look|watch|decide|entscheid\w*|think|sehen|see|worry|ueberleg\w*) /,
  WISHED =
    / (?:i (?:want|wanna|need|would like|would love)|id (?:like|love)|can i|could i|ich (?:will|moechte|wuerde|wuerd|haett\w*)|(?:will|moechte|wuerde|wuerd) ich) /,
  NOW = / (?:now|right away|jetzt|sofort|immediately|gleich jetzt|asap) /;
/** An order they want at a time of its own. Nothing here can wait for one, and doing it at once isn't what they said. */
export function timed(said: string): boolean {
  const t = ` ${said.replace(/\s+/g, ' ').trim()} `;
  if (
    / (?:tell me|alert|notify|ping|bescheid|melde?|erinner\w*|remind|heads up|let me know|warn\w*|weck\w*) /.test(t) &&
    !/ (?:remind|erinner\w*) /.test(t)
  )
    return false;
  const waits = WAITING.exec(t);
  if (waits && DOING_IT.test(t.slice(waits.index))) return true;
  const parts = t.split(/ (?:[,.!?;:]|and|und|because|weil|cause|cos|since|denn|damit|so|but|aber|also|then|dann)(?= )/);
  // "I wanted to wait until tomorrow, but do it now."
  if (parts.length > 1 && NOW.test(`${parts.at(-1)!} `) && !TIMES.test(`${parts.at(-1)!} `)) return false;
  return parts.some((part) => {
    const c = `${part.trim() ? ` ${part.trim()} ` : ' '}`,
      m = TIMES.exec(c);
    if (
      !m ||
      !DOING_IT.test(`${c.slice(0, m.index)} ${c.slice(m.index + m[0].length)} `) ||
      NO_PLAN.test(c.slice(0, m.index + 1)) ||
      NOW.test(c)
    )
      return false;
    // "Later at 42,000": it is the price that it waits for.
    if (/^ (?:later|spaeter|nachher|afterwards)$/.test(m[0]) && / (?:at|bei|auf|unter|ueber|below|above) [ND]\d+ /.test(c)) return false;
    return !LIFE_THEN.test(c) && (WISHED.test(c) || !/ (?:i|ich) /.test(c));
  });
}
/** "50 of btc a day", "every time it drops 2 percent": nothing here is done more than once. */
const OFTEN = '(?:day|week|month|hour|morning|evening|night|payday|tag|woche|monat|stunde|morgen|abend)',
  AGAIN_AND_AGAIN = patterned(
    ` (?:(?:every|each|jede[nrsm]?) (?:single |other |zweite[nrsm]? |first |ersten? )?(?:${OFTEN}|${DAY})|(?:M\\d+|[NDC]\\d+|dollars?|bucks|worth) (?:a|an|per|pro|am|im|die) ${OFTEN}(?= $| (?:of|in|von|into|auf) )|daily|weekly|monthly|taeglich|woechentlich|monatlich|(?:every|each) time (?:it|he|the price|M\\d+)|(?:jedes ?mal|immer) wenn (?:er|es|der kurs|der preis|M\\d+))(?= )`,
  );
export function repeats(said: string): boolean {
  const t = ` ${said.replace(/\s+/g, ' ').trim()} `;
  return t.split(/ (?:[,.!?;:]|and|und|because|weil|cause|cos|but|aber)(?= )/).some((part) => {
    const c = ` ${part.trim()} `,
      m = AGAIN_AND_AGAIN.exec(c);
    return (
      !!m &&
      (/ [NDC]\d+ /.test(t) || / M\d+ /.test(c)) &&
      (DOING_IT.test(c) || /^ (?:put )?[NDC]\d+ .*M\d+ /.test(c) || / M\d+ .*[ND]\d+ /.test(c) || / [ND]\d+ .*M\d+ /.test(c)) &&
      !/ (?:wie|like|as|than|als|not|nicht|call it|what|costs?|kostet\w*|zahl\w*|pay|paying|rent|times?|schau\w*|check|checks|look|guck\w*|i|ich|my|mein\w*|he|she|er|sie|says|said|sagt|schreibt|nervt|closes?|candle|chart|kerze) /.test(
        ` ${c.slice(0, m.index)} `,
      )
    );
  });
}
/** A stop that goes along with the price. */
export const trails = (said: string): boolean => {
  const t = ` ${said.replace(/\s+/g, ' ').trim()} `;
  return (
    / (?:trailing|trailed|trail|nachziehende[nrms]?|mitlaufende[nrms]?|mitwandernde[nrms]?|(?:stop|stopp|sl)(?: \S+){0,5} (?:mitlaufen|mitlaeuft|mitwandern|mitwandert|mitziehen|mitzieht|nachlaufen|follow\w*|trails?|move up with|moves up with|go up with|goes up with)) /.test(
      t,
    ) && !/ (?:fixed|fest\w*|normal\w*|no trailing|not trailing|kein\w* trailing|nicht trailing) /.test(t)
  );
};
