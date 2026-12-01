import { perpsCopy } from './copy';

/** One flat panel: a thin header row with its link group's square, its name and the market it follows; its body scrolls. */
export function Panel({
  name,
  symbol,
  testId,
  figures,
  tools,
  children,
}: {
  name: string;
  symbol: string;
  testId: string;
  /** Figures right after the market (the chart's last price and change). */
  figures?: React.ReactNode;
  /** Keys at the head's end, after the market (the chart's alert key). */
  tools?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = perpsCopy.useCopy();
  return (
    <section className="pd-panel" aria-label={name} data-testid={testId}>
      <header className="pd-panel-head">
        <span className="pd-link" role="img" aria-label={t('Link group', { symbol })} data-group="a" />
        <span className="pd-panel-name">{name}</span>
        <span className="pd-panel-market lt-num">{symbol}</span>
        {figures}
        {tools}
      </header>
      <div className="pd-panel-body">{children}</div>
    </section>
  );
}
