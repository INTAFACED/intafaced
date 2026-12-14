import { ServiceOffNotice, type NotConnectedCode } from '@intafaced/ui/lit/templates';
import { serviceOffCopy } from '../../shared/service-off';

export function ServiceOffNote({ code, action, role }: { code: NotConnectedCode; action: string; role?: 'note' | 'status' }) {
  const { t } = serviceOffCopy.useCopy();
  return <ServiceOffNotice code={code} sentence={t('sentence', { action, dependency: t(code) })} role={role} />;
}
