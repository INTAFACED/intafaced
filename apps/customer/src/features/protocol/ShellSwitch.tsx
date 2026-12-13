import { protocolCopy } from './copy';
import { lastShellRoute, type ShellName } from './shell-state';
import { usePreferences } from '../../shared/preferences';
import './shell-switch.css';

export function ShellSwitch({ current, here, className }: { current: ShellName; here: string; className?: string }) {
  const { language } = usePreferences();
  const { t } = protocolCopy.forLocale(language);
  const href = (shell: ShellName) => (shell === current ? here : lastShellRoute(shell));
  return (
    <nav className={className ? `web3-switch ${className}` : 'web3-switch'} aria-label={t('shellSwitch')}>
      <a href={href('exchange')} aria-current={current === 'exchange' ? 'page' : undefined}>
        {t('shellExchange')}
      </a>
      <a href={href('web3')} aria-current={current === 'web3' ? 'page' : undefined}>
        {t('shellWeb3')}
      </a>
    </nav>
  );
}
