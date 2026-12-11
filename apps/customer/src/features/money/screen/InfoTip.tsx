import { InfoTip as KitInfoTip } from '@intafaced/ui/lit';

export function InfoTip({ text, label, side = 'bottom' }: { text: string; label: string; side?: 'bottom' | 'right' }) {
  return <KitInfoTip text={text} label={label} side={side === 'right' ? 'end' : 'below'} data-testid="if-tip" />;
}
