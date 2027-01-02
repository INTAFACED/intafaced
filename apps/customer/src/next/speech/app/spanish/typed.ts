/**
 * What somebody types into Search in Spanish, in the English words that Search already answers: whole questions, the names of rooms, and orders
 * (`order.ts`). What an order means is read in one place, and that place reads English.
 */
import { orderInEnglish } from './order.ts';
import { payInEnglish } from './pays.ts';

const COIN = '([a-z][a-z0-9]{1,9})';
/** What somebody asks the meaning of, as Search explains it. */
const WORDS: Readonly<Record<string, string>> = {
  'stop loss': 'stop loss',
  stop: 'stop loss',
  'take profit': 'take profit',
  'trailing stop': 'trailing stop',
  funding: 'funding',
  spread: 'spread',
  pnl: 'pnl',
  apalancamiento: 'leverage',
  margen: 'margin',
  liquidacion: 'liquidation',
  'precio de liquidacion': 'liquidation',
  'orden limite': 'limit order',
  'orden de mercado': 'market order',
  deslizamiento: 'slippage',
};
const WHEN: Readonly<Record<string, string>> = {
  hoy: 'today',
  ayer: 'yesterday',
  'esta semana': 'this week',
  'la semana pasada': 'last week',
};
const TIME = `(${Object.keys(WHEN).join('|')})`;
type Says = string | ((...by: string[]) => string | null);
/** The whole line, without accents and marks. */
const LINES: readonly (readonly [line: string, says: Says])[] = [
  // ---- what there is
  ['cuanto (?:puedo|podria) gastar(?: ahora| hoy)?|que puedo gastar', 'how much can i spend'],
  ['cuanto (?:dinero |saldo )?tengo(?: en total)?|(?:cual es )?mi saldo|saldo', 'how much do i have'],
  ['cuanto (?:dinero )?puedo (?:retirar|sacar)', 'how much can i withdraw'],
  ['(?:cual es )?(?:mi )?poder de compra|cuanto puedo (?:operar|usar para operar)', 'buying power'],
  // ---- is it safe
  ['(?:ya )?(?:me )?puedo (?:ir|irme|desconectar|desconectarme|salir)(?: ya| ahora| tranquilo| tranquila)?', 'can i walk away'],
  ['(?:me )?puedo (?:dormir|dormirme|ir a dormir|irme a dormir)(?: ya| tranquilo| tranquila)?', 'can i sleep'],
  ['estoy (?:a salvo|segur[oa]|en peligro)|esta (?:todo )?(?:bien|segura mi cuenta)', 'am i safe'],
  ['que (?:me )?necesita(?: mi atencion| de mi)?|que tengo que hacer|que hay pendiente', 'what needs me'],
  ['(?:que|cual) operacion necesita (?:mi )?atencion', 'which trade needs attention'],
  ['(?:donde estan|cuales son|ver) mis stops?(?: loss)?|mis stops?(?: loss)?', 'where are my stops'],
  [
    '(?:cuanto falta para|a cuanto estoy de|que tan lejos estoy de) (?:la |mi )?liquidacion|(?:mi )?precio de liquidacion',
    'how far to liquidation',
  ],
  ['(?:cual es )?mi apalancamiento|que apalancamiento tengo', 'what is my leverage'],
  // ---- what if
  [
    `(?:(?:y|que pasa|que pasaria|que pierdo|cuanto pierdo) )?si (todo|el mercado|${COIN.slice(1, -1)}) (cae|baja|cayera|bajara|sube|subiera) (?:un |el )?(\\d{1,2}(?:[.,]\\d)?) ?%`,
    (what, way, n) =>
      `what if ${/^(?:todo|el mercado)$/.test(what!) ? 'everything' : what!} ${/^sub/.test(way!) ? 'rises' : 'falls'} ${n!.replace(',', '.')}%`,
  ],
  ['cuanto puedo perder(?: hoy)?', 'how much can i lose'],
  // ---- results
  ['(?:cual (?:es|fue) )?(?:mi )?peor dia', 'worst day'],
  ['por que (?:estoy )?(?:pierdo|perdiendo|perdi|he perdido|voy perdiendo|estoy en perdidas)(?: dinero| plata)?', 'why am i down'],
  ['por que (?:estoy )?(?:gano|ganando|gane|voy ganando)(?: hoy)?', 'why am i up today'],
  [`como me (?:fue|va|ha ido)(?: ${TIME})?`, (when) => `how did i do ${WHEN[when ?? ''] ?? 'this week'}`],
  [`cuanto (?:gane|he ganado|perdi|he perdido|llevo)(?: ${TIME})?`, (when) => `how did i do ${WHEN[when ?? ''] ?? 'this week'}`],
  ['como (?:estoy operando|opero)', 'how am i trading'],
  ['(?:cual es )?(?:mi )?(?:porcentaje|tasa) de (?:aciertos?|ganadoras)', 'win rate'],
  ['(?:cuanto (?:pague|he pagado) (?:en|de) |mis )comisiones|(?:cuanto pague en |mis )?comisiones(?: de| en)? este mes', 'fees this month'],
  ['(?:cuanto pague en |mis )?comisiones(?: de)? hoy', 'fees today'],
  ['que me (?:perdi|he perdido)|que paso mientras no estaba', 'what did i miss'],
  // ---- orders and trades
  ['(?:ver |mostrar )?(?:mis )?ordenes(?: abiertas| en espera| pendientes)?', 'open orders'],
  ['cuantas ordenes (?:estan esperando|estan en espera|tengo|hay)(?: abiertas| en espera)?', 'how many orders are waiting'],
  ['(?:ver |mostrar )?mis (?:operaciones|posiciones)(?: abiertas)?|(?:operaciones|posiciones)(?: abiertas)?', 'my trades'],
  ['(?:pon(?:er)? (?:el )?)?apalancamiento (?:a |de |en )?(\\d{1,3}) ?x?', (n) => `leverage ${n!}x`],
  // ---- bills
  ['(?:que |mis )?facturas (?:vencen|pendientes|por pagar)|que facturas tengo', 'what bills are due'],
  ['(?:estan )?(?:cubiertas mis facturas|mis facturas (?:estan )?cubiertas)', 'are my bills covered'],
  ['puedo pagar (?:el alquiler|la renta)|me alcanza para (?:el alquiler|la renta)', 'can i pay my rent'],
  // ---- markets
  [`(?:a cuanto esta |precio (?:de|del) |cuanto (?:vale|cuesta) (?:el |un )?)${COIN}`, (coin) => `${coin!} price`],
  [`(?:tasa de )?funding (?:de|del) ${COIN}`, (coin) => `${coin!} funding`],
  [`(?:esta subiendo|sube) ${COIN}`, (coin) => `is ${coin!} up`],
  [`(?:esta bajando|cae|baja) ${COIN}`, (coin) => `is ${coin!} down`],
  ['(?:las |los )?que mas suben(?: hoy)?|(?:los )?mayores ganadores', 'top gainers'],
  ['(?:las |los )?que mas (?:caen|bajan)(?: hoy)?|(?:los )?mayores perdedores', 'biggest losers today'],
  [
    `(?:que es|que significa|explicame) (?:el |la |un |una |los |las )?(${Object.keys(WORDS).join('|')})`,
    (word) => `what is ${WORDS[word!]!}`,
  ],
  [
    '(?:que )?(?:esta |estan )?(?:subiendo|sube|suben)(?: mas)? hoy|(?:los )?ganadores(?: de)? hoy|que se (?:mueve|esta moviendo)(?: hoy)?',
    'top gainers',
  ],
  ['que (?:esta |estan )?(?:bajando|cayendo|baja|cae)(?: mas)? hoy|(?:los )?perdedores(?: de)? hoy', 'biggest losers today'],
  [
    `(?:como (?:va|esta) )(?:mi )?(?:operacion|posicion|trade|largo|corto)(?: (?:de|en))? ${COIN}|como va (?:mi )?${COIN}`,
    (a, b) => `how is my ${(a || b)!} trade doing`,
  ],
  [`(?:accion|acciones) (?:de )?${COIN}`, (coin) => `${coin!} stock`],
  // ---- rooms and settings
  ['ayuda|ayudame', 'help'],
  ['(?:que es esto|como funciona (?:esto|la app))', 'show me around'],
  ['(?:cambiar (?:el |de )?)?idioma(?: a espanol)?|(?:en )?espanol', 'language'],
  ['cambiar (?:mi |la )?contrasena|olvide mi contrasena', 'change my password'],
  ['cambiar (?:mi )?nombre', 'change my name'],
  ['cuanto cuesta(?: esto)?', 'what does a trade cost'],
  ['(?:bloquear|congelar|bloquea|congela) (?:la |mi )?tarjeta|perdi mi tarjeta', 'freeze my card'],
  ['(?:ver )?mi tarjeta', 'my card'],
  ['pagar (?:el |mi |la )?(?:alquiler|renta)', 'pay my rent'],
  ['soporte|contactar (?:con )?soporte|hablar con (?:alguien|soporte)', 'write to support'],
  ['invitar (?:a )?un amigo', 'invite a friend'],
  ['(?:eliminar|borrar|cerrar) mi cuenta', 'close my account'],
  ['como (?:funciona|pongo|poner|se pone|coloco|configuro|uso) (?:un |el |mi )?stop(?: loss)?', 'how does a stop loss work'],
  ['(?:cuanto cuesta|que cuesta) (?:una operacion|operar)|cuales son las comisiones', 'what does a trade cost'],
  ['como (?:saco|retiro) (?:mi |el )?dinero|(?:mover|pasar|enviar) (?:mi )?dinero a mi billetera', 'take money out'],
  ['retirar(?: dinero| fondos)?|sacar dinero', 'take money out'],
  ['depositar(?: dinero| fondos)?|(?:anadir|agregar|ingresar) (?:dinero|fondos)|deposito', 'deposit'],
  ['(?:ocultar|esconder) (?:los |mis )?(?:importes|montos|cantidades|saldos?)', 'hide amounts'],
  ['cerrar (?:la |mi )?sesion|salir de (?:la |mi )?cuenta', 'sign out'],
  ['(?:es|esto es) dinero (?:real|de verdad)', 'is this real money'],
  ['(?:informe|archivo|reporte) (?:de |para )(?:los )?impuestos|impuestos', 'tax file'],
  ['prepara(?:r)? mi manana', 'set up my morning'],
  ['igual que la ultima manana', 'same morning as last time'],
];
/** Made at the first line somebody types, and not before the first page. */
let lines: readonly (readonly [RegExp, Says])[] | null = null;
const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[¿?¡!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:]+$/, '');
/** Only what is a whole question or the name of a room in Spanish. No order comes out of it. */
export function wholeInEnglish(typed: string): string | null {
  if (typed.length > 160) return null;
  const text = plain(typed);
  lines ??= LINES.map(([line, says]) => [new RegExp(`^(?:${line})$`), says]);
  for (const [line, says] of lines) {
    const [hit, ...by] = line.exec(text) ?? [];
    if (hit) return typeof says === 'string' ? says : says(...by);
  }
  return null;
}
export function inEnglish(typed: string): string | null {
  if (typed.length > 160) return null;
  const whole = wholeInEnglish(typed);
  if (whole !== null) return whole;
  const order = orderInEnglish(plain(typed));
  // "Send 40 to maya" is read everywhere. With a note, or the name in front, it is read from here.
  return order === null || (/^send /.test(order) && !/^send \S+(?: \S+)? to \S+$/.test(order)) ? (payInEnglish(typed) ?? order) : order;
}
