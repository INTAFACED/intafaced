import { defineCopy } from '../../../shared/i18n';
import { InfoTip } from './InfoTip';

const en = {
  namedSpacesMissing: 'Named spaces aren’t included right now, so this total may be lower than your full balance.',
  namedSpacesShort: 'Named spaces not included',
} as const;
const es = {
  namedSpacesMissing: 'Los espacios con nombre no están incluidos ahora mismo, así que este total puede ser menor que tu saldo completo.',
  namedSpacesShort: 'Espacios con nombre no incluidos',
} satisfies Record<keyof typeof en, string>;
const fr = {
  namedSpacesMissing: 'Les espaces nommés ne sont pas inclus pour le moment ; ce total peut donc être inférieur à ton solde complet.',
  namedSpacesShort: 'Espaces nommés non inclus',
} satisfies Record<keyof typeof en, string>;
const totalNoteCopy = defineCopy('customer.totalNote', en, { es, fr });

export function DerivedTotalNote({ source, className }: { source: 'server' | 'derived'; className: string }) {
  const { t } = totalNoteCopy.useCopy();
  if (source !== 'derived') return null;
  return (
    <p className={className} data-testid="derived-total-note">
      {t('namedSpacesMissing')}
    </p>
  );
}

export function DerivedTotalTag({ source, className }: { source: 'server' | 'derived'; className: string }) {
  const { t } = totalNoteCopy.useCopy();
  if (source !== 'derived') return null;
  return (
    <span className={className} data-testid="derived-total-note">
      {t('namedSpacesShort')}
      <InfoTip text={t('namedSpacesMissing')} label={t('namedSpacesShort')} />
    </span>
  );
}
