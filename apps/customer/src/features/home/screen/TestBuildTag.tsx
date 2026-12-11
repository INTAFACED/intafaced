import { homeCopy } from './copy';
import { StatusTag } from './volt-parts';
import { isTestBuild } from '../../../shared/test-build';

export function TestBuildTag() {
  const { t } = homeCopy.useCopy();
  return isTestBuild() ? <StatusTag testId="home-total-test" test status="pending" label={t('TEST')} /> : null;
}
