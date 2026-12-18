import type { NotConnectedCode } from '../../contracts.js';
export { NOT_CONNECTED_CODES, type NotConnectedCode } from '../../contracts.js';

export interface ServiceOffNoticeProps {
  code: NotConnectedCode;
  sentence: string;
  className?: string;
  role?: 'note' | 'status';
}

export function ServiceOffNotice({ code, sentence, className, role }: ServiceOffNoticeProps) {
  return (
    <p className={['service-off lt-service-off', className].filter(Boolean).join(' ')} data-not-connected={code} role={role}>
      {sentence} <span className="lt-service-off-code">{code}</span>
    </p>
  );
}
