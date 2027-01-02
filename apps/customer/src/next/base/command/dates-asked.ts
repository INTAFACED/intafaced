/** Whether a typed sentence asks when a big date is. */
import type { BigDateKind } from '../../plug/big-dates.ts';

const KIND: readonly (readonly [RegExp, readonly BigDateKind[]])[] = [
  [/\b(?:fed|fomc|federal reserve|powell|reserva federal)\b/, ['fed']],
  [/\b(?:ecb|bce|lagarde)\b/, ['ecb']],
  [/\b(?:cpi|ipc)\b/, ['cpi']],
  [/\bpce\b/, ['pce']],
  [/\b(?:inflation|inflacion)\b/, ['cpi', 'pce']],
  [/\b(?:jobs|nfp|non ?-?farm|payrolls?|unemployment|empleo|nominas|desempleo|paro)\b/, ['jobs']],
  [/\b(?:eia|(?:oil|crude) (?:inventor(?:y|ies)|stocks?|stockpiles?|reserves?)|inventarios de(?:l)? (?:petroleo|crudo))\b/, ['oil']],
  // Never the bare word: a rate is also what funding, a loan and a currency have.
  [
    /\b(?:(?:interest )?rate (?:decision|cut|hike|meeting)s?|(?:decision|bajada|subida|recorte|anuncio)(?:es|s)? (?:de |en |sobre )?(?:los |las )?(?:tipos|tasas)(?: de interes)?)\b/,
    ['fed', 'ecb'],
  ],
];
/** What stands around the name of a date and asks for nothing else. With any other word in it the sentence is about something else, such as an order. */
const AROUND =
  /\b(?:when|what|whats|which|time|day|date|is|are|s|the|a|next|upcoming|coming|this|today|todays|tomorrow|tonight|week|month|us|usa|eu|at|on|in|of|for|does|do|will|come|comes|out|print|report|reports|release|releases|released|data|figures?|numbers?|rate|rates|interest|meetings?|decisions?|cuts?|hikes?|announcement|calendar|schedule|dates?|show|me|cuando|que|es|son|el|la|los|las|proxim[oa]s?|siguiente|de|del|hoy|manana|esta|este|semana|mes|hora|dia|fecha|sale|salen|dato|datos|informe|reunion|reuniones|decision|tipos|tasas|interes|anuncio|calendario|eeuu|ee|uu|estados|unidos|en|se|publica)\b/g;
const TODAY =
    /^(?:whats? (?:is )?(?:on |happening |coming up |due )?today|(?:any |big )?(?:events?|dates?) today|todays (?:events?|dates?|calendar)|que (?:hay|viene|toca)(?: para)? hoy|(?:fechas|eventos)(?: importantes)?(?: de| para)? hoy)$/,
  ALL =
    /^(?:(?:show (?:me )?(?:the )?)?(?:economic|macro|events?) (?:calendar|events?|dates?)|(?:the )?big dates|whats? (?:is )?(?:on |happening |coming up |due )?(?:tomorrow|this week)|(?:any |big )?(?:events?|dates?) (?:tomorrow|this week)|calendario(?: economico| macro)|(?:fechas|eventos) (?:importantes|economic[oa]s)|que (?:hay|viene|toca)(?: para)? (?:manana|esta semana)|eventos (?:manana|esta semana))$/;
export interface DatesAsked {
  /** Null: whatever there is. */
  readonly kinds: readonly BigDateKind[] | null;
  /** Only of this day. */
  readonly today: boolean;
}
/** "fed meeting", "cpi", "when is the next jobs report", "what's today", "reunión de la fed", "qué hay hoy". Null: it is about something else. */
export function datesAsked(text: string): DatesAsked | null {
  const said = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘'`]/g, '')
    .replace(/[¿?¡!.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (TODAY.test(said)) return { kinds: null, today: true };
  if (ALL.test(said)) return { kinds: null, today: false };
  let rest = said;
  const kinds = new Set<BigDateKind>();
  for (const [names, which] of KIND) {
    if (!names.test(rest)) continue;
    // "Fed rate decision" is the Fed's alone.
    if (!(kinds.size && which.length > 1)) for (const kind of which) kinds.add(kind);
    rest = rest.replace(new RegExp(names, 'g'), ' ');
  }
  return kinds.size && !rest.replace(AROUND, ' ').trim() ? { kinds: [...kinds], today: false } : null;
}
