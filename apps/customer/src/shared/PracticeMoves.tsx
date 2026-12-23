import { practiceCopy } from './practice-copy';

/** Stands where a deposit or a withdrawal would, while the venue's money is practice money. */
export function PracticeMoves() {
  const { t } = practiceCopy.useCopy();
  return (
    <p className="lt-hint" data-practice="moves">
      {t('moves')}
    </p>
  );
}
