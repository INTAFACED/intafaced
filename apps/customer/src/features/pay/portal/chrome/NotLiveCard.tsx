import './chrome.css';

export type AllowlistCode =
  | 'rail.bank'
  | 'rail.card'
  | 'rail.crypto'
  | 'vendor.kyc'
  | 'vendor.aml'
  | 'vendor.sms'
  | 'vendor.email'
  | 'vendor.tax'
  | 'feed.market'
  | 'chain.go'
  | 'hardware'
  | 'licence'
  | 'owner.decision'
  | 'audit.external';
