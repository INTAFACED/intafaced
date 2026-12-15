import { ChooseField } from '@intafaced/ui/app';
import { coinCopy } from './copy';

export function QuotePicker({ quotes, quote, onQuote }: { quotes: readonly string[]; quote: string; onQuote: (quote: string) => void }) {
  const { t } = coinCopy.useCopy();
  if (quotes.length < 2) return null;
  return (
    <div style={{ minInlineSize: 0 }} data-testid="quote-pill">
      <ChooseField
        label={t('Price in {quote}', { quote })}
        options={quotes.map((option) => ({ value: option, label: option }))}
        value={quote}
        onChange={onQuote}
        inline
      />
    </div>
  );
}
