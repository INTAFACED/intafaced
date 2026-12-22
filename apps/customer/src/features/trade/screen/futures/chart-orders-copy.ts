import { defineCopy, type CopyMessage } from '../../../../shared/i18n';

const en = {
  'Menu name': 'Orders on the chart',
  'Order title': '{side} {size} {base} at {price}',
  'Order part': '{filled} filled',
  'Order reduces': 'reduce-only',
  Buy: 'Buy',
  Sell: 'Sell',
  Change: 'Change price or size',
  Cancel: 'Cancel order',
  'Start title': 'New order at {price}',
  'Start buy': 'Buy limit',
  'Start sell': 'Sell limit',
  'Start trades': 'trades now',
  'Start buy at': 'Start a buy at {price}',
  'Start sell at': 'Start a sell at {price}',
  Cancelling: 'Cancelling {order}…',
  'Change named': 'Edit {order}',
  'Cancel named': 'Cancel {order}',
} as const;

const es = {
  'Menu name': 'Órdenes en el gráfico',
  'Order title': '{side} {size} {base} a {price}',
  'Order part': '{filled} ejecutado',
  'Order reduces': 'solo reducir',
  Buy: 'Compra',
  Sell: 'Venta',
  Change: 'Cambiar precio o tamaño',
  Cancel: 'Cancelar orden',
  'Start title': 'Nueva orden a {price}',
  'Start buy': 'Compra límite',
  'Start sell': 'Venta límite',
  'Start trades': 'se ejecuta ya',
  'Start buy at': 'Empezar una compra a {price}',
  'Start sell at': 'Empezar una venta a {price}',
  Cancelling: 'Cancelando {order}…',
  'Change named': 'Editar {order}',
  'Cancel named': 'Cancelar {order}',
} satisfies Record<keyof typeof en, CopyMessage>;

const fr = {
  'Menu name': 'Ordres sur le graphique',
  'Order title': '{side} {size} {base} à {price}',
  'Order part': '{filled} exécuté',
  'Order reduces': 'réduction seule',
  Buy: 'Achat',
  Sell: 'Vente',
  Change: 'Modifier le prix ou la taille',
  Cancel: 'Annuler l’ordre',
  'Start title': 'Nouvel ordre à {price}',
  'Start buy': 'Achat limite',
  'Start sell': 'Vente limite',
  'Start trades': 's’exécute aussitôt',
  'Start buy at': 'Commencer un achat à {price}',
  'Start sell at': 'Commencer une vente à {price}',
  Cancelling: 'Annulation : {order}…',
  'Change named': 'Modifier {order}',
  'Cancel named': 'Annuler {order}',
} satisfies Record<keyof typeof en, CopyMessage>;

export const chartOrderMenuCopy = defineCopy('trade.perps.chart-orders', en, { es, fr });
