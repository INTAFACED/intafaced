/**
 * An order in Spanish, in the English words of the same order: "compra 100 dólares de eth con stop 2%" is "buy $100 of eth with stop 2%". It decides
 * nothing. What the line means, and every amount in it, is read by the one reader there is (`live/say/reader.ts`), and the same review follows. So a word
 * that isn't known here goes on as it was typed, and that reader refuses it; and a word that would change the order ("si", "no", "casi") leaves the whole
 * line as it is. Words of Mexico, Argentina and Spain stand side by side, without their accents.
 */
type Says = string | ((...by: string[]) => string);
/** "1.000", "2,5" and "100": as it was typed, because which amount it is isn't decided here. */
const N = String.raw`(?:\d+(?:[.,]\d+)*|\.\d+)`,
  DOLLARS = String.raw`(?:\$|dolares?|usd[ct]?|dls|dlls|verdes)`,
  /** Nothing of a word may stand before or behind. */
  END = String.raw`(?![\p{L}\d])`,
  ITS = '(?:(?:mi|mis|la|las|el|los|un|una|su) )?',
  TO = '(?: (?:de|del|a|al|en|en el|en la|en un|a un|a una|a la|de un|de la|sobre))?',
  OF = '(?: (?:de|del|en|a|al))?',
  TRADE = '(?:posicion|posiciones|operacion|operaciones|trades?)',
  /** "Compra", "comprar", "compre", "comprá", "cómprame", "comprarme", "comprate", "compro". */
  verb = (stem: string, ends: string): string => `${stem}(?:${ends})(?:me|le|te|se|lo|la|los|las|nos)?`,
  PUT = `(?:${verb('p[ou]n', '|er|ga|go|e')}|${verb('coloc', 'a|ar|o')}|${verb('coloqu', 'e')}|${verb('ajust', 'a|ar|e|o')}|${verb('mov', 'er|e')}|${verb('muev', 'e|a|o')}|${verb('sub', 'e|ir|i')}|${verb('baj', 'a|ar|o')}|${verb('cambi', 'a|ar|e|o')}|${verb('configur', 'a|ar|e|o')})`,
  TAKE_OFF = `(?:${verb('cancel', 'a|ar|e|o')}|${verb('anul', 'a|ar|e|o')}|${verb('elimin', 'a|ar|e|o')}|${verb('borr', 'a|ar|e|o')})`,
  /** "Saca todo mi btc" wants to sell or to withdraw, and cancels nothing. So these two count only beside a stop, a target or an order. */
  TAKE_AWAY = `(?:${verb('quit', 'a|ar|e|o')}|${verb('sac', 'a|ar|o')})`,
  OPEN = `(?:${verb('abr', 'e|ir|i|o|a')}|${verb('entr', 'a|ar|o|e')}|ir|voy|vamos|vete|ponte|ponete|ponme|poneme)`,
  STOP = String.raw`(?:stop[ -]?loss|stop|sl)`,
  TARGET = String.raw`(?:take[ -]?profit|tp|objetivo|toma(?:r)?(?: de)? (?:ganancias?|beneficios?)|recogida de beneficios)`,
  ENTRY = '(?:(?:al |a la |en la |en el )?(?:precio de )?(?:entrada|compra)|break ?even)';
const COMMA = '([1-9]\\d{0,2}),(\\d{3})(?= (?:de )?\\p{L})';
/** What stands in the line, the longest first. What is written back is English. `_` is a word that says nothing by itself. */
const PARTS: readonly (readonly [part: string, says: Says])[] = [
  // ---- politely
  ['por favor|porfa(?:vor)?|hola|oye|che|quiero|quisiera|querria|necesito|me gustaria|puedes|podes|podrias|puede|ahora(?: mismo)?|ya', '_'],
  // ---- buy and sell, long and short
  [`(?:${PUT} |${verb('hac', 'e|er')} |${verb('cre', 'a|ar|e|o')} )?${ITS}orden(?: limitada| limite)?(?: de)? compra(?: limitada)?`, 'buy'],
  [`(?:${PUT} |${verb('hac', 'e|er')} |${verb('cre', 'a|ar|e|o')} )?${ITS}orden(?: limitada| limite)?(?: de)? venta(?: limitada)?`, 'sell'],
  [`${verb('(?:inv[ie]+rt|revi?ert|gir)', 'e|ir|i|o|a|ar')} ${ITS}${TRADE}(?: (?:de|en))?`, 'flip'],
  [`(?:dar?|dale|darle|doy|dame)(?: la)? vuelta(?: (?:a|de|en))?(?: ${ITS}${TRADE}(?: (?:de|en))?)?`, 'flip'],
  [`${verb('compr', 'a|ar|e|o')}|${verb('inv[ie]+rt', 'e|ir|i|o|a')}|${verb('met', 'e|er|o')}`, 'buy'],
  [`${verb('vend', 'e|er|o|a')}`, 'sell'],
  [`(?:${OPEN} )?(?:(?:en |un |una |al )?(?:${TRADE} )?(?:en )?)(?:largo|larga|long)`, 'long'],
  [`(?:${OPEN} )?(?:(?:en |un |una |al )?(?:${TRADE} )?(?:en )?)(?:corto|corta|short)`, 'short'],
  [verb('longue', 'a|ar|o'), 'long'],
  [verb('shorte', 'a|ar|o'), 'short'],
  [`${OPEN}(?: ${ITS}${TRADE})?`, 'open'],
  // ---- close, cancel, half
  [`todos(?: (?:mis|los))? (?:largos|longs)|(?:mis|los) (?:largos|longs)`, 'all longs'],
  [`todos(?: (?:mis|los))? (?:cortos|shorts)|(?:mis|los) (?:cortos|shorts)`, 'all shorts'],
  [`todas(?: (?:mis|las))? ${TRADE}|(?:mis|las) (?:posiciones|operaciones)`, 'all positions'],
  [`todas(?: (?:mis|las))? ordenes(?: abiertas| pendientes)?|(?:mis|las) ordenes(?: abiertas| pendientes)?`, 'all orders'],
  [`${ITS}ordenes(?: abiertas| pendientes)?${OF}|${ITS}orden(?: abierta| pendiente)?${OF}`, 'orders'],
  [`${ITS}${TRADE}${OF}`, 'position'],
  [`(?:${verb('c[ie]+rr', 'a|ar|e|o')}|${verb('liquid', 'a|ar|e|o')}|sal|salir|salgo|salte|salirme|salime)(?: de)?`, 'close'],
  [`${verb('redu[cz]', 'e|ir|i|o|co|ca')}|${verb('recort', 'a|ar|e|o')}`, 'reduce'],
  [`(?:${TAKE_OFF}|${TAKE_AWAY})(?: (?:mi|mis|la|las|el|los))?(?= (?:${STOP}|${TARGET}))`, 'cancel'],
  [`${TAKE_AWAY}(?= (?:(?:todas |mis |las |la |mi )*)orden)`, 'cancel'],
  [TAKE_OFF, 'cancel'],
  [`(?:la |una )?mitad${OF}`, 'half of'],
  [`(?:un )?tercio${OF}`, 'a third of'],
  [`(?:un )?cuarto${OF}`, 'quarter of'],
  ['todo (?:mi|el|lo de|lo que tengo (?:de|en))', 'all my'],
  ['todos mis|todas mis', 'all my'],
  ['todo|todas|todos', 'everything'],
  ['exactamente|justo', 'exactly'],
  ['(?:excepto|menos|salvo)(?: (?:el|la|lo de|los|las))?', 'except'],
  // ---- where it ends
  [`sin (?:un |ningun )?${STOP}`, 'no stop'],
  [`sin (?:un |ningun )?${TARGET}`, 'no target'],
  [`(?:${PUT} )?(?:con )?${ITS}${STOP} ${ENTRY}`, 'stop to entry'],
  [
    `(?:${PUT} )?(?:con )?${ITS}${STOP}${TO} (${N}) ?(?:%|por ciento)(?: (?:por |mas |hacia )?(abajo|debajo|arriba|encima)(?: de(?:l precio| la entrada))?)?`,
    (n, way) => `stop ${n}%${way && ` <${way}>`}`,
  ],
  [`(?:${PUT} )?(?:con )?${ITS}${STOP}${TO} \\$? ?(${N}(?: ?k)?)(?: ?${DOLLARS})?`, (n) => `stop ${n}`],
  [
    `(?:${PUT} )?(?:con )?${ITS}${TARGET}${TO} (${N}) ?(?:%|por ciento)(?: (?:por |mas |hacia )?(abajo|debajo|arriba|encima)(?: de(?:l precio| la entrada))?)?`,
    (n, way) => `target ${n}%${way && ` <${way}>`}`,
  ],
  [`(?:${PUT} )?(?:con )?${ITS}${TARGET}${TO} \\$? ?(${N}(?: ?k)?)(?: ?${DOLLARS})?`, (n) => `target ${n}`],
  [`(?:${PUT} )?(?:con )?${ITS}${STOP}${OF}`, 'stop'],
  [`(?:${PUT} )?(?:con )?${ITS}${TARGET}${OF}`, 'target'],
  [`${ENTRY}`, 'to entry'],
  // ---- at which price
  ['(?:a |al |en )?(?:orden(?: a| de)? |precio (?:de |del )?)?(?:mercado|precio actual)', 'market'],
  [
    `(?:(?:a|al|en|con) )?(?:(?:un|el) )?(?:orden |precio )?limit(?:e|ada?)?(?: (?:de|del|a|en))?(?: (?:un |el )?precio de)? \\$? ?(${N}(?: ?k)?)(?: ?${DOLLARS})?`,
    (n) => `limit ${n}`,
  ],
  [`(?:a|al|en)(?: (?:un|el))? precio(?: de| del)? \\$? ?(${N}(?: ?k)?)(?: ?${DOLLARS})?`, (n) => `at ${n}`],
  // ---- how much
  [
    `(?:con )?(?:un )?(?:${verb('arriesg', 'a|ar|o|ando')}|arriesgue|riesgo|perdida maxima|maxima perdida|perder(?: como)? maximo)(?: (?:maximo|maxima))?(?: (?:de|del|el|un))?`,
    'risk',
  ],
  [`(?:el )?(${N}) ?(?:%|por ciento)(?: de (?:mi|la) (?:cuenta|saldo|capital))`, (n) => `${n}% of my account`],
  [`(?:(?:el|al|a|un|en|en un|con el) )?(${N}) ?(?:%|por ciento)(?: (?:de|del))?`, (n) => `${n}% of`],
  [`(?:con )?(?:un )?(?:apalancamiento|palanca|apalancad[oa])(?: (?:de|a|al|x))? ?x? ?(\\d+)(?: ?x| veces)?`, (n) => `${n}x`],
  [`(?:(?:a|con|en|por) )?(?:(\\d+) ?x|x ?(\\d+)|(\\d+) veces)(?: de)?(?: (?:apalancamiento|palanca))?`, (a, b, c) => `${a || b || c}x`],
  [`(?:margen )?aislad[oa]`, 'isolated'],
  [`(?:margen )?cruzad[oa]`, 'cross'],
  [`(?:a|en) \\$? ?(${N}(?: ?k)?)(?: ?(?:${DOLLARS}))?`, (n) => `at ${n}`],
  [`(?:por valor de|por|con|de) \\$ ?(${N}(?: ?k)?)`, (n) => `$${n}`],
  [`(?:por valor de|por|con|de) (${N}(?: ?k)?) ?${DOLLARS}`, (n) => `$${n}`],
  [`(?:por valor de|por|con|de) (${N}(?: ?k)?)`, (n) => `with ${n}`],
  [`\\$ ?(${N}(?: ?k)?)(?: ?(?:usd[ct]?|dolares?))?`, (n) => `$${n}`],
  [`(${N}(?: ?k)?) ?${DOLLARS}`, (n) => `$${n}`],
  // "1,500 sol" is a coin and a half in Madrid and fifteen hundred in Mexico City. Written with a point, the reader asks which.
  [COMMA, (w, d) => `${w}.${d}`],
  [`(${N}(?: ?k)?)`, (n) => n.replace(' ', '')],
  ['medi[oa]', '0.5'],
  ['uno|una?', '1'],
  // ---- the small words between
  ['y|e', 'and'],
  ['con|el|la|los|las|lo|al', '_'],
  ['de|del|en|a', 'of'],
  ['mi|mis', 'my'],
  // ---- markets with a Spanish name
  ['bitcoins|bitcoines', 'bitcoin'],
  ['ethers?|eter(?:es)?|ethereums', 'eth'],
  ['oro', 'gold'],
  ['plata', 'silver'],
  ['petroleo', 'oil'],
];
/** They change what the whole line asks for, so a line with one of them is never half understood. "No" stands in "no stop" alone. */
const CHANGES =
  /(?:^| )(?:no|ni|nunca|si|cuando|casi|solo|solamente|cada|pero|hasta|desde|entre|mientras|luego|despues|antes|aunque|o|u|mas|otro|otra|excepcion|manana|hoy|pesos?|euros?|eur|mxn|ars|lucas|palos|millon(?:es)?)(?= |$)/;
/** One of them, or the line is no Spanish order: a name, a question, or an order in English. */
const ORDER = /(?:^| )(?:buy|sell|long|short|flip|close|reduce|cancel|remove|stop|target|risk)(?= |$)/;
const TENS: Readonly<Record<string, string>> = {
  diez: '10',
  quince: '15',
  veinte: '20',
  veinticinco: '25',
  treinta: '30',
  cuarenta: '40',
  cincuenta: '50',
  cien: '100',
  doscientos: '200',
  trescientos: '300',
  cuatrocientos: '400',
  quinientos: '500',
  seiscientos: '600',
  setecientos: '700',
  ochocientos: '800',
  novecientos: '900',
  dos: '2',
  tres: '3',
  cuatro: '4',
  cinco: '5',
};
/** "Mil", "dos mil" and "2,5 mil", and a number that is one word. Two of them in a row ("dos mil quinientos") are no number, and stay as they are typed. */
const counted = (line: string): string => {
  const WORD = Object.keys(TENS).join('|'),
    one = (w: string): string => TENS[w] ?? w;
  return line
    .replace(new RegExp(`(?<![\\p{L}\\d.,])(${WORD}|${N}) mil(?! (?:${WORD}|cien|ciento|\\d))${END}`, 'gu'), (_, w: string) => `${one(w)}k`)
    .replace(new RegExp(`(?<![\\p{L}\\d.,])(?<!(?:mil|\\dk?) )mil(?! (?:${WORD}|cien|ciento|\\d))${END}`, 'gu'), '1000')
    .replace(new RegExp(`(?<![\\p{L}\\d.,])(?<!(?:mil|\\d) )(${WORD})(?! (?:mil|y|${WORD}))${END}`, 'gu'), (_, w: string) => one(w));
};

// ---------------------------------------------------------------- money that moves
const PLACES: readonly (readonly [RegExp, string])[] = [
    [/^(?:(?:mi|la) )?(?:billetera|cartera|wallet|monedero)(?: propia)?$/, 'wallet'],
    [/^(?:(?:mi|la) )?(?:cuenta(?: de trading)?|trading)$/, 'trading'],
    [/^(?:(?:mi|la) )?(?:cuenta de gastos|gastos|tarjeta)$/, 'spending'],
  ],
  placeOf = (name: string): string | null => PLACES.find(([re]) => re.test(name))?.[1] ?? null,
  /** USDT is a coin of its own here: what is sent in it must not leave in another one. */
  PAID = String.raw`(?:\$|dolares?|usdc?|dls|dlls|verdes)`,
  MUCH = String.raw`(\$? ?${N}(?: ?k)?(?: ?${PAID}(?![a-z]))?|todo)(?: (?:de |en )?([a-z][a-z0-9]{1,9}))?`,
  ALMOST = /^(?:de|a|para|y|con|el|la|mi|en)$/,
  amountIn = (much: string, coin: string | undefined): string | null =>
    coin && ALMOST.test(coin)
      ? null
      : // "1,500 eth" is a coin and a half to one of them and fifteen hundred to the other. Written with a point it is asked.
        coin && coin !== 'usdc' && /^[1-9]\d{0,2},\d{3}$/.test(much)
        ? `${much.replace(',', '.')} ${coin}`
        : `${much === 'todo' ? 'all' : /\$|usd|dol|dls|dlls|verdes/.test(much) ? `$${/[\d.,]+(?: ?k)?/.exec(much)![0].replace(' ', '')}` : much.replace(' ', '')}${coin ? ` ${coin}` : ''}`,
  SEND = `(?:${verb('envi', 'a|ar|e|o')}|${verb('mand', 'a|ar|e|o')}|${verb('transfi?er', 'e|ir|i|o|a')}|${verb('pas', 'a|ar|e|o')})`,
  PAY = `(?:${verb('pag', 'a|ar|o')}|${verb('pagu', 'e')})`,
  WITHDRAW = `(?:${verb('reti?r', 'a|ar|e|o')}|${verb('sac', 'a|ar|o')})`,
  DEPOSIT = `(?:${verb('deposit', 'a|ar|e|o')}|${verb('ingres', 'a|ar|e|o')}|${verb('anad', 'e|ir|i|o')}|${verb('agreg', 'a|ar|o')})`,
  MOVE = `(?:${SEND}|${verb('m[ou]+e?v', 'e|er|o')})`;
type Money = readonly [line: string, says: (...by: string[]) => string | null];
const MONEY: readonly Money[] = [
  [`${WITHDRAW} ${MUCH}(?: (?:de(?: mi)? (?:trading|cuenta)))?(?: a (.+))?`, (much, coin, to) => leaves(amountIn(much!, coin), to)],
  [
    `${DEPOSIT} ${MUCH}(?: (?:a|en) (.+))?`,
    (much, coin, to) => {
      const is = amountIn(much!, coin);
      return is && (!to || placeOf(to) === 'trading') ? `deposit ${is}` : null;
    },
  ],
  [
    `${MOVE} ${MUCH} (?:de|desde) (.+?) a (.+)`,
    (much, coin, from, to) => {
      const [is, a, b] = [amountIn(much!, coin), placeOf(from!), placeOf(to!)];
      return is && a && b ? `move ${is} from ${a} to ${b}` : null;
    },
  ],
  [`${SEND} ${MUCH} (?:a|para) (.+)`, (much, coin, to) => given('send', amountIn(much!, coin), to!)],
  [`${SEND} (?:a|para) (.+?) ${MUCH}`, (to, much, coin) => given('send', amountIn(much!, coin), to!)],
  [`${PAY} ${MUCH} (?:a|para) (.+)`, (much, coin, to) => given('pay', amountIn(much!, coin), to!)],
  [`${PAY} (?:a|para) (.+?) ${MUCH}`, (to, much, coin) => given('pay', amountIn(much!, coin), to!)],
  [
    `(?:avis|alert|notific)(?:a|ar|e|ame|arme|eme)(?:me)? (?:cuando|si) ([a-z][a-z0-9]{1,9}) (?:llegue|llega|baje|baja|suba|sube|caiga|cae|toque|toca|alcance|alcanza|este|esta)(?: (?:a|en|hasta|de))? \\$? ?(${N}(?: ?k)?)(?: ?${DOLLARS})?`,
    (coin, at) => `tell me when ${coin!} hits ${at!.replace(' ', '')}`,
  ],
  [
    `(?:pon|ponme|poner|crea|crear)?(?: )?(?:una )?alerta (?:de|en|para|a) ([a-z][a-z0-9]{1,9}) (?:a|en) \\$? ?(${N}(?: ?k)?)(?: ?${DOLLARS})?`,
    (coin, at) => `tell me when ${coin!} hits ${at!.replace(' ', '')}`,
  ],
];
const leaves = (is: string | null, to: string | undefined): string | null =>
  !is
    ? null
    : !to
      ? `withdraw ${is}`
      : placeOf(to) === 'wallet'
        ? `withdraw ${is}`
        : /^0x[0-9a-f]{40}$/.test(to)
          ? `send ${is} to ${to}`
          : null;
/** Somebody by name, of three words at most, or an address. A word that says more about the payment isn't dropped: then the line stays. */
const given = (how: 'send' | 'pay', is: string | null, to: string): string | null => {
  if (!is) return null;
  const place = placeOf(to);
  if (place)
    return how === 'send'
      ? place === 'wallet'
        ? `withdraw ${is}`
        : place === 'trading'
          ? `deposit ${is}`
          : `move ${is} to ${place}`
      : null;
  return /^(?:0x[0-9a-f]{40}|@?\p{L}[\p{L}\d_.'-]*(?: \p{L}[\p{L}\d_.'-]*){0,2})$/u.test(to) &&
    !/(?:^| )(?:por|para|de|del|cada|con|y|en|el|la|mi|hoy|manana|todos|todas)(?= |$)/.test(to)
    ? `${how} ${is} to ${to}`
    : null;
};

// ---------------------------------------------------------------- the whole line
let parts: readonly (readonly [RegExp, Says])[] | null = null,
  money: readonly (readonly [RegExp, Money[1]])[] | null = null;
/** `text`: in small letters, without accents and question marks. Null: it is no order in Spanish, or one that isn't understood as a whole. */
export function orderInEnglish(text: string): string | null {
  const line = counted(
    text
      .replace(/(?:us|u)\$[sd]?|\$us/g, '$')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  money ??= MONEY.map(([re, says]) => [
    new RegExp(`^(?:(?:por favor|porfa|quiero|quisiera|necesito|puedes) )?${re}(?: por favor)?$`, 'u'),
    says,
  ]);
  for (const [re, says] of money) {
    const hit = re.exec(line);
    if (hit) return says(...hit.slice(1));
  }
  if (CHANGES.test(line.replace(/,/g, ' '))) return null;
  parts ??= PARTS.map(([part, says]) => [new RegExp(`(?:${part})${/[%$]\)?$/.test(part) ? '' : END}`, 'uy'), says]);
  const out: string[] = [];
  let at = 0,
    isSpanish = false;
  while (at < line.length) {
    if (line[at] === ' ') {
      at++;
      continue;
    }
    if (line[at] === ',' || line[at] === ';') {
      if (out.length) out[out.length - 1] += line[at]!;
      at++;
      continue;
    }
    let best: { end: number; says: string } | null = null;
    for (const [re, says] of parts) {
      re.lastIndex = at;
      const hit = re.exec(line);
      // The one that takes in most is the one that is meant, and of two that take in the same the first.
      if (hit?.[0] && at + hit[0].length > (best?.end ?? 0))
        best = { end: at + hit[0].length, says: typeof says === 'string' ? says : says(...hit.slice(1).map((x) => x ?? '')) };
    }
    const end = best?.end ?? /[ ,;]|$/.exec(line.slice(at))!.index + at,
      was = line.slice(at, end).trim();
    if (best && best.says !== was && (!/^[\d$.,%kx ]+$/.test(was) || /^\d+,\d{3}$/.test(was))) isSpanish = true;
    out.push(best ? best.says : was);
    at = Math.max(end, at + 1);
  }
  const words = out.filter((one) => one !== '_').join(' ');
  const said = words
    .replace(/_([,;])/g, '$1')
    // "50% of" and "half of" with nothing behind them, and a small word that leads to nothing.
    .replace(/(?: of)+(?= (?:of|and|at|stop|target|limit|risk|with|long|short|market|no|\$?\d)\b|[,;]|$)/g, '')
    .replace(/^of /, '')
    .replace(/\bof (?:of )+/g, 'of ')
    // "Cancela las órdenes de btc" and "cierra la posición de btc" name the market behind.
    .replace(/\bposition (?!$)/, 'position ')
    .replace(/\s+([,;])/g, '$1')
    .trim()
    .replace(/(stop|target)( [\d.,]+%) <(\w+)>/g, (_, what: string, much: string, way: string) => {
      // "2% abajo" says nothing new of a long's stop. Anywhere else it may turn the order round, so the word stays and the reader asks.
      const side = /\b(?:long|buy)\b/.test(words) ? 1 : /\b(?:short|sell)\b/.test(words) ? -1 : 0,
        goes = /abajo|debajo/.test(way) ? -1 : 1;
      return what + much + (side !== 0 && goes === (what === 'stop' ? -side : side) ? '' : ` ${way}`);
    });
  return isSpanish && ORDER.test(said) ? said : null;
}

/** The other way: a line that Search offers, in the words somebody would type. Each pair is read back by the list above. */
const BACK: readonly (readonly [RegExp, string])[] = [
  [/^tell me when (\S+) hits (\S+)$/, 'avísame cuando $1 llegue a $2'],
  [/^(send|pay) (\$?[\d.,]+k?(?: [a-z]\w*)?) to (.+)$/, '$1 $2 a $3'],
  [/^send /, 'enviar '],
  [/^pay /, 'pagar '],
  [/^withdraw /, 'retirar '],
  [/^deposit /, 'depositar '],
  [/\bhalf of everything\b/, 'la mitad de todo'],
  [/\bhalf (?:of )?/, 'la mitad de '],
  [/\b(?:a )?third of /, 'un tercio de '],
  [/\b(?:a )?quarter of /, 'un cuarto de '],
  [/([\d.,]+%) of my account\b/, '$1 de mi cuenta'],
  [/([\d.,]+%) of /, 'el $1 de '],
  [/\ball longs\b/, 'todos los largos'],
  [/\ball shorts\b/, 'todos los cortos'],
  [/\ball positions\b/, 'todas mis posiciones'],
  [/\ball orders\b/, 'todas mis órdenes'],
  [/\borders (?:of )?/, 'las órdenes de '],
  [/\beverything\b/, 'todo'],
  [/\bexcept\b/, 'menos'],
  [/\bno stop\b/, 'sin stop'],
  [/\bno target\b/, 'sin take profit'],
  [/\bto entry\b/, 'en la entrada'],
  [/\btarget\b/, 'take profit'],
  [/\blimit\b/, 'límite'],
  [/\b(?:at )?market\b/, 'a mercado'],
  [/\bat (?=\$?\d)/, 'a '],
  [/\brisk\b/, 'arriesga'],
  [/\bexactly\b/, 'exactamente'],
  [/\bbuy\b/, 'comprar'],
  [/\bsell\b/, 'vender'],
  [/\bclose\b/, 'cerrar'],
  [/\bflip\b/, 'dar la vuelta a'],
  [/\bcancel\b/, 'cancelar'],
  [/\bremove\b/, 'quitar'],
  [/\bwith\b/, 'con'],
  [/\band\b/, 'y'],
  [/\bof\b/, 'de'],
  [/\bmy\b/, 'mi'],
];
/** What both lines must have in common, word for word: everything but the small words. */
const core = (line: string): string =>
  line
    .toLowerCase()
    .replace(/\b(?:of|with|and|a|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** Null: it has a word that isn't in the list, or it wouldn't come back as the very same order. Then it stays as it is. */
export function orderInSpanish(line: string, back: (text: string) => string | null): string | null {
  const end = /\s*$/.exec(line)![0],
    said = BACK.reduce(
      (text, [from, to]) => text.replace(new RegExp(from, from.flags + (from.source.startsWith('^') ? '' : 'g')), to),
      line.trim(),
    );
  if (said === line.trim()) return null;
  const left = new Set(said.toLowerCase().match(ENGLISH) ?? []);
  return !left.size && core(back(said) ?? '') === core(line) ? said + end : null;
}
const ENGLISH =
  /(?<!\p{L})(?:half|off|over|minutes|hours|steps|orders?|position|spot|coin|reduce|only|then|when|if|hits|falls|rises|tell|move|set|take|out|in|to|from|add|trail|worth|all|every|each|last|same|again|the|an)(?!\p{L})/gu;
