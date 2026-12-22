import { ScaleChart, type ScaleProps } from '@intafaced/ui/app';
import '@intafaced/ui/app/scale.css';
import { num } from '../data/figures';
import { TIMEFRAME_MS } from '../data/derive';
import { observeResize } from './outside';
import { useProduct } from './product';
import { chartValue } from './chart-value';
import { defineCopy } from './i18n';

export const historySteps = { ...TIMEFRAME_MS, '1w': 7 * TIMEFRAME_MS['1d'] };

const copy = defineCopy(
  'customer.history',
  {
    measure: 'Measure',
    choose: 'Pick a start',
    done: 'Done',
    next: 'Next reading',
    previous: 'Previous reading',
    gap: 'Gaps in history',
    quiet: 'No trades in the level parts',
    average: 'Average price, then the last trade. The shade covers every trade.',
    missing: 'Unavailable',
    movement: 'Bars · absolute changes including transfers',
    movementTable: 'Absolute balance movement between readings · USD',
    balance: 'Balance history · USD',
    pnl: 'Cumulative P&L · USD',
    close: 'Close',
    start: 'Start',
    end: 'End',
    change: 'Balance change',
    price: 'Price change',
    profit: 'P&L change',
    high: 'High',
    low: 'Low',
    open: 'Open',
    order: 'Untimed closes',
    candle: 'Interval start',
    shortVolume: 'Vol {base}',
    interval: '{interval} close',
    reset: 'Reset',
  },
  {
    es: {
      measure: 'Medir',
      choose: 'Elige el inicio',
      done: 'Listo',
      next: 'Lectura siguiente',
      previous: 'Lectura anterior',
      gap: 'Faltan datos',
      quiet: 'Sin operaciones en los tramos planos',
      average: 'Precio medio y la última operación. La sombra cubre todas las operaciones.',
      missing: 'No disponible',
      movement: 'Las barras muestran cambios absolutos del saldo con transferencias',
      movementTable: 'Movimiento absoluto del saldo entre lecturas · USD',
      balance: 'Historial de saldo · USD',
      pnl: 'Pérdidas y ganancias acumuladas · USD',
      close: 'Cierre',
      start: 'Inicio',
      end: 'Fin',
      change: 'Cambio de saldo',
      price: 'Cambio de precio',
      profit: 'Cambio en pérdidas y ganancias',
      high: 'Máximo',
      low: 'Mínimo',
      open: 'Apertura',
      order: 'Cierres sin hora',
      candle: 'Inicio del intervalo',
      shortVolume: 'Vol. {base}',
      interval: 'Cierre de {interval}',
      reset: 'Reiniciar',
    },
    fr: {
      measure: 'Mesurer',
      choose: 'Choisir le début',
      done: 'Terminé',
      next: 'Relevé suivant',
      previous: 'Relevé précédent',
      gap: 'Données manquantes',
      quiet: 'Aucun échange sur les parties plates',
      average: 'Prix moyen, puis le dernier échange. La zone ombrée couvre tous les échanges.',
      missing: 'Indisponible',
      movement: 'Barres de variation absolue du solde, transferts inclus',
      movementTable: 'Variation absolue du solde entre relevés · USD',
      balance: 'Historique du solde · USD',
      pnl: 'Gains et pertes cumulés · USD',
      close: 'Clôture',
      start: 'Début',
      end: 'Fin',
      change: 'Variation du solde',
      price: 'Variation du prix',
      profit: 'Variation des gains et pertes',
      high: 'Haut',
      low: 'Bas',
      open: 'Ouverture',
      order: 'Clôtures sans horaire',
      candle: 'Début de l’intervalle',
      shortVolume: 'Vol. {base}',
      interval: 'Clôture sur {interval}',
      reset: 'Effacer',
    },
  },
);

export function HistoryChart({
  asset,
  quote,
  tickSize,
  period,
  inspect,
  kind,
  ...rest
}: Omit<ScaleProps, 'words' | 'inspect' | 'exact' | 'format' | 'volume' | 'chartValue' | 'observeResize'> & {
  asset?: string;
  quote?: string;
  tickSize?: string | null;
  period?: string;
  inspect?: (value: string) => string;
}) {
  const { t } = copy.useCopy();
  const desktop = useProduct() === 'desktop';
  const format = (v: string) => {
    if (kind !== 'market') return num.historyMoney(v, kind === 'pnl', true);
    const price = num.historyAxisPrice(v, tickSize);
    return price.length > 14 ? num.marketPrice({ tickSize }, v) : price;
  };
  const exact = (v: string) => (kind === 'market' ? num.historyPrice(v, tickSize, quote) : num.historyMoney(v, kind === 'pnl'));
  const reading = kind === 'balance' ? t('balance') : kind === 'pnl' ? t('pnl') : period ? t('interval', { interval: period }) : t('close');
  const activity = kind === 'balance' ? 'USD' : asset ? t('shortVolume', { base: asset }) : '';
  return (
    <ScaleChart
      presentation={desktop ? 'trace' : 'standard'}
      {...rest}
      chartValue={chartValue}
      observeResize={observeResize}
      kind={kind}
      format={format}
      exact={exact}
      inspect={inspect ?? exact}
      volume={asset ? (v) => num.exact(v) + ' ' + asset : undefined}
      words={{
        reading,
        activity,
        measure: t('measure'),
        reset: t('reset'),
        choose: t('choose'),
        done: t('done'),
        next: t('next'),
        previous: t('previous'),
        gap: t(kind === 'market' ? 'quiet' : 'gap'),
        average: t('average'),
        missing: t('missing'),
        order: t('order'),
        interval: t('candle'),
        start: t('start'),
        end: t('end'),
        open: t('open'),
        low: t('low'),
        high: t('high'),
        description: kind === 'balance' ? t('movement') : reading,
        activityCaption: kind === 'balance' ? t('movementTable') : undefined,
        change: t(kind === 'balance' ? 'change' : kind === 'market' ? 'price' : 'profit'),
      }}
    />
  );
}
