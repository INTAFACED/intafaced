/** What somebody meets between opening the app and paying a friend: an order, its stop, closing, taking money out and paying. */
export default {
  // ---------------------------------------------------------------- an order, and what the exchange said to it
  "The {guard} at {trigger} isn't confirmed yet: we are asking the exchange.":
    'El {guard} en {trigger} aún no está confirmado: estamos preguntando al exchange.',
  "The {guard} at {trigger} and the {guard2} at {trigger2} aren't confirmed yet: we are asking the exchange.":
    'El {guard} en {trigger} y el {guard2} en {trigger2} aún no están confirmados: estamos preguntando al exchange.',
  "Don't send it again.": 'No envíes la orden otra vez.',
  'Close {coin}: no answer from the exchange yet': 'Cerrar {coin}: el exchange aún no responde',
  'An order filled before it was cancelled: your {coin} long of {size} is open.':
    'Una orden se ejecutó antes de cancelarse: tienes abierto un long de {coin} de {size}.',
  'An order filled before it was cancelled: your {coin} short of {size} is open.':
    'Una orden se ejecutó antes de cancelarse: tienes abierto un short de {coin} de {size}.',
  "Whether it has a {guard} can't be read right now.": 'Ahora no se puede leer si tiene {guard}.',
  'Its {guard} covers all of it.': 'Su {guard} lo cubre entero.',
  '{size} of it has no {guard}.': '{size} no tienen {guard}.',
  'An order may have filled before it was cancelled.': 'Puede que una orden se ejecutara antes de cancelarse.',
  "Your orders can't be read right now, so they can't be cancelled with it.":
    'Ahora no se pueden leer tus órdenes, así que no se pueden cancelar junto con esto.',
  "Your positions can't be read back right now.": 'Ahora no se pueden volver a leer tus posiciones.',
  'Also cancel {n} waiting orders: {items}.': 'Cancelar también {n} órdenes en espera: {items}.',
  'Also cancel 1 waiting order: {items}.': 'Cancelar también 1 orden en espera: {items}.',
  'Cancel {n} waiting orders: {items}.': 'Cancelar {n} órdenes en espera: {items}.',
  'Set a {guard} on one open trade, for all of it.': 'Poner un {guard} en una operación abierta, para toda ella.',
  'Set a {guard} on {n} open trades, for all of it.': 'Poner un {guard} en {n} operaciones abiertas, para cada una entera.',
  // ---------------------------------------------------------------- what an order does to the other trades and the bills, beside the order (`base/draft-impact-words.ts`)
  'Liquidates your {trade} now': 'Liquida tu {trade} ahora',
  'Liquidates your {trade} and 1 more trade now': 'Liquida tu {trade} y 1 operación más ahora',
  'Liquidates your {trade} and {n} more trades now': 'Liquida tu {trade} y {n} operaciones más ahora',
  'Liquidates your {trade} in this move': 'Liquida tu {trade} en este movimiento',
  'Liquidates your {trade} and 1 more trade in this move': 'Liquida tu {trade} y 1 operación más en este movimiento',
  'Liquidates your {trade} and {n} more trades in this move': 'Liquida tu {trade} y {n} operaciones más en este movimiento',
  'Puts your {trade} in danger': 'Pone en peligro tu {trade}',
  'Puts your {trade} and 1 more trade in danger': 'Pone en peligro tu {trade} y 1 operación más',
  'Puts your {trade} and {n} more trades in danger': 'Pone en peligro tu {trade} y {n} operaciones más',
  'Moves the liquidation of your {coin} long to {price}': 'Mueve la liquidación de tu long de {coin} a {price}',
  'Moves the liquidation of your {coin} long to {price}, and puts 1 more trade in danger':
    'Mueve la liquidación de tu long de {coin} a {price}, y pone en peligro 1 operación más',
  'Moves the liquidation of your {coin} long to {price}, and puts {n} more trades in danger':
    'Mueve la liquidación de tu long de {coin} a {price}, y pone en peligro {n} operaciones más',
  'Moves the liquidation of your {coin} long to {price}, past your stop':
    'Mueve la liquidación de tu long de {coin} a {price}, más allá de tu stop',
  'Moves the liquidation of your {coin} long to {price}, past your stop, and puts 1 more trade in danger':
    'Mueve la liquidación de tu long de {coin} a {price}, más allá de tu stop, y pone en peligro 1 operación más',
  'Moves the liquidation of your {coin} long to {price}, past your stop, and puts {n} more trades in danger':
    'Mueve la liquidación de tu long de {coin} a {price}, más allá de tu stop, y pone en peligro {n} operaciones más',
  'Moves the liquidation of your {coin} long {what}': 'Mueve la liquidación de tu long de {coin} {what}',
  'Moves the liquidation of your {coin} long {what}, and puts 1 more trade in danger':
    'Mueve la liquidación de tu long de {coin} {what}, y pone en peligro 1 operación más',
  'Moves the liquidation of your {coin} long {what}, and puts {n} more trades in danger':
    'Mueve la liquidación de tu long de {coin} {what}, y pone en peligro {n} operaciones más',
  'Moves the liquidation of your {coin} short to {price}': 'Mueve la liquidación de tu short de {coin} a {price}',
  'Moves the liquidation of your {coin} short to {price}, and puts 1 more trade in danger':
    'Mueve la liquidación de tu short de {coin} a {price}, y pone en peligro 1 operación más',
  'Moves the liquidation of your {coin} short to {price}, and puts {n} more trades in danger':
    'Mueve la liquidación de tu short de {coin} a {price}, y pone en peligro {n} operaciones más',
  'Moves the liquidation of your {coin} short to {price}, past your stop':
    'Mueve la liquidación de tu short de {coin} a {price}, más allá de tu stop',
  'Moves the liquidation of your {coin} short to {price}, past your stop, and puts 1 more trade in danger':
    'Mueve la liquidación de tu short de {coin} a {price}, más allá de tu stop, y pone en peligro 1 operación más',
  'Moves the liquidation of your {coin} short to {price}, past your stop, and puts {n} more trades in danger':
    'Mueve la liquidación de tu short de {coin} a {price}, más allá de tu stop, y pone en peligro {n} operaciones más',
  'Moves the liquidation of your {coin} short {what}': 'Mueve la liquidación de tu short de {coin} {what}',
  'Moves the liquidation of your {coin} short {what}, and puts 1 more trade in danger':
    'Mueve la liquidación de tu short de {coin} {what}, y pone en peligro 1 operación más',
  'Moves the liquidation of your {coin} short {what}, and puts {n} more trades in danger':
    'Mueve la liquidación de tu short de {coin} {what}, y pone en peligro {n} operaciones más',
  'Leaves {sum} too little for {names}': 'Deja {sum} de menos para {names}',
  'Leaves too little for {names}': 'Deja demasiado poco para {names}',
  'Leaves {sum} too little for {names}, and 1 more bill falls short': 'Deja {sum} de menos para {names}, y a 1 factura más le falta dinero',
  'Leaves too little for {names}, and 1 more bill falls short': 'Deja demasiado poco para {names}, y a 1 factura más le falta dinero',
  'Leaves {sum} too little for {names}, and {n} more bills fall short':
    'Deja {sum} de menos para {names}, y a {n} facturas más les falta dinero',
  'Leaves too little for {names}, and {n} more bills fall short': 'Deja demasiado poco para {names}, y a {n} facturas más les falta dinero',
  'Leaves {sum} too little for {names} ({note})': 'Deja {sum} de menos para {names} ({note})',
  'Leaves too little for {names} ({note})': 'Deja demasiado poco para {names} ({note})',
  'Leaves {sum} too little for {names} ({note}), and 1 more bill falls short':
    'Deja {sum} de menos para {names} ({note}), y a 1 factura más le falta dinero',
  'Leaves too little for {names} ({note}), and 1 more bill falls short':
    'Deja demasiado poco para {names} ({note}), y a 1 factura más le falta dinero',
  'Leaves {sum} too little for {names} ({note}), and {n} more bills fall short':
    'Deja {sum} de menos para {names} ({note}), y a {n} facturas más les falta dinero',
  'Leaves too little for {names} ({note}), and {n} more bills fall short':
    'Deja demasiado poco para {names} ({note}), y a {n} facturas más les falta dinero',
  '{first} and leaves {sum} too little for {names}': '{first} y deja {sum} de menos para {names}',
  '{first} and leaves too little for {names}': '{first} y deja demasiado poco para {names}',
  '{first} and leaves {sum} too little for {names}, and 1 more bill falls short':
    '{first} y deja {sum} de menos para {names}, y a 1 factura más le falta dinero',
  '{first} and leaves too little for {names}, and 1 more bill falls short':
    '{first} y deja demasiado poco para {names}, y a 1 factura más le falta dinero',
  '{first} and leaves {sum} too little for {names}, and {n} more bills fall short':
    '{first} y deja {sum} de menos para {names}, y a {n} facturas más les falta dinero',
  '{first} and leaves too little for {names}, and {n} more bills fall short':
    '{first} y deja demasiado poco para {names}, y a {n} facturas más les falta dinero',
  '{first} and leaves {sum} too little for {names} ({note})': '{first} y deja {sum} de menos para {names} ({note})',
  '{first} and leaves too little for {names} ({note})': '{first} y deja demasiado poco para {names} ({note})',
  '{first} and leaves {sum} too little for {names} ({note}), and 1 more bill falls short':
    '{first} y deja {sum} de menos para {names} ({note}), y a 1 factura más le falta dinero',
  '{first} and leaves too little for {names} ({note}), and 1 more bill falls short':
    '{first} y deja demasiado poco para {names} ({note}), y a 1 factura más le falta dinero',
  '{first} and leaves {sum} too little for {names} ({note}), and {n} more bills fall short':
    '{first} y deja {sum} de menos para {names} ({note}), y a {n} facturas más les falta dinero',
  '{first} and leaves too little for {names} ({note}), and {n} more bills fall short':
    '{first} y deja demasiado poco para {names} ({note}), y a {n} facturas más les falta dinero',
  '{sum} in all, {rest} left': '{sum} en total, quedan {rest}',
  '{sum} in all, {rest} can go to them': '{sum} en total, {rest} pueden ir a eso',
  '{sum} in all, {rest} can leave': '{sum} en total, {rest} pueden salir',
  '{sum} can leave': '{sum} pueden salir',
  '{sum} can go to it': '{sum} pueden ir a eso',
  'after {sum} funding': 'después de {sum} de funding',
  'with {sum} in wallet': 'con {sum} en la billetera',
  '{name} and safe money': '{name} y el dinero a salvo',
  '{name} and what else is due by then': '{name} y lo demás que vence hasta entonces',
  '{name}, what else is due by then and safe money': '{name}, lo demás que vence hasta entonces y el dinero a salvo',
  '{price}, {pct} away': '{price}, a {pct} de distancia',
  'With {open} open, {missing} is missing for {names}, overdue, even with all that can leave trading.':
    'Con {open} en curso, faltan {missing} para {names}, vencida, incluso con todo lo que puede salir de Trading.',
  'With {open} open, something is missing for {names}, overdue, even with all that can leave trading.':
    'Con {open} en curso, falta algo para {names}, vencida, incluso con todo lo que puede salir de Trading.',
  // ---------------------------------------------------------------- what can go wrong with an open trade
  '{name} {pct} lower: what its {guard} costs isn’t known right now.': '{name} {pct} más abajo: ahora no se sabe lo que cuesta su {guard}.',
  '{name} {pct} higher: what its {guard} costs isn’t known right now.':
    '{name} {pct} más arriba: ahora no se sabe lo que cuesta su {guard}.',
  '{name} takes no orders now: {words} You can’t get out until it opens, and its {guard} may not work.':
    '{name} no acepta órdenes ahora: {words} No puedes salir hasta que abra, y puede que su {guard} no funcione.',
  '{name} takes no orders now: {words} You can’t get out until it opens.':
    '{name} no acepta órdenes ahora: {words} No puedes salir hasta que abra.',
  'Your {one} and your {two} aren’t there': 'Tu {one} y tu {two} no están',
  'The change was accepted, and now no {one} and no {two} is listed. Look at {coin} before you leave it alone.':
    'El cambio fue aceptado y ahora no aparece ningún {one} ni ningún {two}. Mira {coin} antes de dejarlo solo.',
  'Cancelled: {order}': 'Cancelada: {order}',
  'You have {coin}. Sell it now, or go short?': 'Tienes {coin}. ¿Venderlo ahora o abrir un short?',
  '{what} is due {day} at {time}.': '{what}: {day} a las {time}.',
  '{browser} on an iPad': '{browser} en un iPad',
  '{browser} on an iPhone': '{browser} en un iPhone',
  '{browser} on a Mac': '{browser} en un Mac',
  '{browser} on an Android phone': '{browser} en un teléfono Android',
  'Done. Check whether you can go.': 'Listo. Comprueba si puedes irte.',
  'What else trades for you is still being read.': 'Todavía se está leyendo qué más opera por ti.',
  // ---------------------------------------------------------------- a coin, and where it lies
  'You have nothing of {name} yet. Buy some to own it, or trade its price in both directions.':
    'Todavía no tienes {name}. Compra un poco para tenerlo, u opera su precio en ambas direcciones.',
  'You have nothing of {name} yet. You can trade its price in both directions.':
    'Todavía no tienes {name}. Puedes operar su precio en ambas direcciones.',
  'Your {coin} lies in your wallet {address}': 'Tu {coin} está en tu billetera {address}',
  'Your {coin} lies in the trading account of your wallet {address}': 'Tu {coin} está en la cuenta de trading de tu billetera {address}',
  'Trading of your INTAFACED wallet': 'Trading de tu billetera de INTAFACED',
  'Pending transfers between your wallets couldn’t be read': 'No se pudieron leer las transferencias pendientes entre tus billeteras',
  // ---------------------------------------------------------------- paying, and what became of it
  '{big} left {from}': '{big} salió de {from}',
  '{cash} is on its way to {into} and takes longer than usual.': '{cash} van en camino a {into} y tardan más de lo normal.',
  'It arrives by itself.': 'Llega solo.',
  'Money in Trading can’t pay a shop or a friend directly.': 'El dinero en Trading no puede pagar directamente a una tienda ni a un amigo.',
  '{name} isn’t connected to your account.': '{name} no está conectada a tu cuenta.',
  'It left Spending': 'Salió de Spending',
  'It leaves Spending': 'Sale de Spending',
  'Got paid by {name}': '{name} te pagó',
  'New recipient, so it can leave from about {billTime}.': 'Destinatario nuevo, así que puede salir desde alrededor del {billTime}.',
  'Not you? Cancel it.': '¿No fuiste tú? Cancélalo.',
  'If you ask now, it counts from {day} at {time}.': 'Si lo pides ahora, cuenta desde {day} a las {time}.',
  'This is paid from your INTAFACED wallet.': 'Esto se paga desde tu billetera de INTAFACED.',
  'Open that one, then pay.': 'Abre esa y luego paga.',
  'You went back before it was signed.': 'Volviste atrás antes de firmarlo.',
  'You went back before it was sent. Nothing left your wallet.': 'Volviste atrás antes de enviarlo. No salió nada de tu billetera.',
  'Payment to {name} wasn’t made': 'El pago a {name} no se hizo',
  'Payment to {name} came back': 'El pago a {name} volvió',
  '{name} wasn’t paid': '{name} no cobró',
  'Came back from a payout': 'Volvió de un pago a varios',
  'The money is with the partner in your name.': 'El dinero está con el socio a tu nombre.',
  'The bank can set it aside from {billTime}.': 'El banco puede apartarlo a partir del {billTime}.',
  'Until then the money stays free in Spending.': 'Hasta entonces el dinero sigue libre en Spending.',
  // ---------------------------------------------------------------- what a hand reads over the scanner of the desk
  'At this price': 'A este precio',
  'Dismiss: Last trade': 'Descartar: Última operación',
  'Bitcoin since {clock}, and how many of the markets here did better':
    'Bitcoin desde las {clock}, y a cuántos mercados de aquí les fue mejor',
  'Change in 24 hours. This scan asks {want}': 'Cambio en 24 horas. Este escáner pide {want}',
  'This scan asks {want}': 'Este escáner pide {want}',
  'above {pct}': 'por encima de {pct}',
  'below {pct}': 'por debajo de {pct}',
  'at least {pct}': 'al menos {pct}',
  'at most {pct}': 'como máximo {pct}',
  '{pct} behind bitcoin since {clock}.': '{pct} por detrás de bitcoin desde las {clock}.',
  '{pct} ahead of bitcoin since {clock}.': '{pct} por delante de bitcoin desde las {clock}.',
  'It moved {pct} itself.': 'Se movió {pct}.',
  'Among the most extreme here.': 'Entre los más extremos de aquí.',
  'Contracts open since {clock}: {pct}.': 'Contratos abiertos desde las {clock}: {pct}.',
  'The price went flat in that time: {pct}.': 'El precio quedó plano en ese tiempo: {pct}.',
  // ---------------------------------------------------------------- the keys of the desk
  'Newest candle': 'Vela más reciente',
  Redo: 'Rehacer',
  'Alert at the pointer': 'Alerta en el puntero',
  // ---------------------------------------------------------------- on a line of the chart
  'Entry {pnl}': 'Entrada {pnl}',
  'Trigger {size}': 'Activación {size}',
  '{guard} trails {trail}': '{guard} sigue a {trail}',
  'Stop our server': 'Stop en nuestro servidor',
  'Stop loss our server': 'Stop loss en nuestro servidor',
  'Take profit our server': 'Take profit en nuestro servidor',
  // ---------------------------------------------------------------- what a trade can lose
  '{pct} lower: {loss}': '{pct} más abajo: {loss}',
  '{pct} higher: {loss}': '{pct} más arriba: {loss}',
  '{name} {pct} lower: {loss} from now if it fills at the {guard}.':
    '{name} {pct} más abajo: {loss} desde ahora si se ejecuta en el {guard}.',
  '{name} {pct} higher: {loss} from now if it fills at the {guard}.':
    '{name} {pct} más arriba: {loss} desde ahora si se ejecuta en el {guard}.',
} as const satisfies Readonly<Record<string, string>>;
