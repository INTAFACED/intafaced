/*
 * The trade page around the Trade sheet (/trade/buy, /trade/convert), in the APP system: the system's page head (its title
 * and its words; on a laptop one line, the way back to Trade and one quiet link at its end), then the sheet and its own
 * lists (app-tradepage, parts-money.css).
 */
import type { ReactNode } from 'react';

export function TradePageHead({
  testId,
  title,
  words,
  crumbs,
  action,
}: {
  testId: string;
  title: ReactNode;
  words?: ReactNode;
  crumbs?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="app-pagehead app-tradepage__head" data-testid={testId}>
      <h1 className="app-title">{title}</h1>
      {words !== undefined ? <p className="app-label app-t2 app-tradepage__words">{words}</p> : null}
      {crumbs !== undefined || action !== undefined ? (
        <div className="app-label app-tradepage__links">
          {crumbs}
          {action}
        </div>
      ) : null}
    </div>
  );
}
