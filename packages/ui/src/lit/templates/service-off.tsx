export const NOT_CONNECTED_CODES = [
  'rail.bank',
  'rail.card',
  'rail.crypto',
  'vendor.kyc',
  'vendor.aml',
  'feed.market',
  'chain.go',
  'hardware',
  'licence',
  'owner.decision',
  'audit.external',
  'vendor.sms',
  'vendor.email',
  'vendor.tax',
  'vendor.travelrule',
  'vendor.cloud',
  'vendor.accounting',
  'feed.news',
  'idp.social',
  'vendor.push',
] as const;
export type NotConnectedCode = (typeof NOT_CONNECTED_CODES)[number];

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
