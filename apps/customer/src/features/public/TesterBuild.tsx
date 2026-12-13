import { betaRooms } from '../../app/beta-volt';
import { isTestBuild } from '../../shared/test-build';
import { testerBuildCopy } from './tester-build-copy';

export function TesterBuild() {
  const { t, languageFor } = testerBuildCopy.useCopy();
  const localStackOwnBuild = isTestBuild() && betaRooms() === undefined;
  if (!localStackOwnBuild) return null;
  return (
    <section className="lt-note lt-stack" aria-labelledby="tester-build-title" data-testid="tester-build" lang={languageFor('title')}>
      <h2 id="tester-build-title">{t('title')}</h2>
      <p>{t('intro')}</p>
      <p>{t('vault')}</p>
      <h3>{t('stepsHeading')}</h3>
      <ol>
        <li>{t('stepConsole')}</li>
        <li>{t('stepPassword')}</li>
        <li>{t('stepCode')}</li>
        <li>{t('stepDevice')}</li>
      </ol>
    </section>
  );
}
