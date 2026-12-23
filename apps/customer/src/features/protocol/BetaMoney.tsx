import { defineCopy } from '../../shared/i18n';
import { networkLabel } from './blockers';

const betaMoneyCopy = defineCopy(
  'protocol.beta-money',
  { says: 'This is beta money on {network}. It has no cash value, so never send real money here.' },
  {
    es: { says: 'Este es dinero de la beta en {network}. No tiene valor en efectivo, así que nunca envíes dinero real aquí.' },
    fr: { says: 'C’est de l’argent de la bêta sur {network}. Il n’a aucune valeur réelle : n’envoyez jamais d’argent réel ici.' },
  },
);

/** What this money is and which network it is on, wherever a person could send some. */
export function BetaMoney({ chainId, className = 'app-label app-t2' }: { chainId: number | readonly number[]; className?: string }) {
  const { t, languageFor } = betaMoneyCopy.useCopy();
  const names = [chainId]
    .flat()
    .map((id) => networkLabel(id))
    .flatMap(({ cashless, name }) => (cashless ? [name] : []));
  if (names.length === 0) return null;
  return (
    <p role="note" className={className} data-testid="beta-money">
      {t('says', { network: new Intl.ListFormat(languageFor('says')).format(names) })}
    </p>
  );
}
