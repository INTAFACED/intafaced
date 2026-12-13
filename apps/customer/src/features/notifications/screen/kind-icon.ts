import type { IconName } from '@intafaced/ui/app';

const KIND_ICON: readonly (readonly [RegExp, IconName])[] = [
  [/^(trade\.venue\.deposit|bank\.deposit\.credited)$/, 'deposit'],
  [/^(pay\.(transfer_received|request_paid)|wallet\.received)$/, 'receive'],
  [/^pay\.(transfer_sent|request_created)$/, 'send'],
  [/^identity\.security\.password_changed$/, 'lock'],
  [/^identity\.security\.api_key/, 'key'],
  [/^identity\.security\.new_device$/, 'shield'],
  [/^identity\.security\.passkey/, 'passkey'],
  [/^identity\.(security|kyc)\./, 'shield'],
  [/^identity\.rank\./, 'star'],
  [/^notify\./, 'mail'],
  [/^alert\./, 'pulse'],
  [/^trade\.(risk|margin_use|position\.liquidated)/, 'alert'],
  [/^trade\./, 'trade'],
  [/^quant\./, 'chart'],
  [/^agents\./, 'agent'],
  [/^p2p\./, 'people'],
  [/^bank\./, 'bank'],
  [/^token\./, 'layers'],
  [/^support\./, 'chat'],
];

export function kindIcon(kind: string): IconName {
  return KIND_ICON.find(([pattern]) => pattern.test(kind))?.[1] ?? 'bell';
}
