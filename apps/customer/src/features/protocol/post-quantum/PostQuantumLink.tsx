import { postQuantumCopy } from './post-quantum-copy';
import { POST_QUANTUM_PATH } from './signing-link';

export function PostQuantumLink() {
  const { t } = postQuantumCopy.useCopy();
  return (
    <section aria-label={t('link')}>
      <a className="lt-link" href={POST_QUANTUM_PATH}>
        {t('link')}
      </a>
      <p className="lt-hint">{t('about2')}</p>
    </section>
  );
}
