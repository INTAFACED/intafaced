import type { ReactNode } from 'react';
import { Pane, Workspace, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/money.css';

export const useDesk = () => useAppProduct() === 'desktop';

export function SpacesDesk({
  title,
  description,
  overview,
  nav,
  selected,
  listTitle,
  listTools,
  createWhy,
  list,
  pots,
  unnamedTitle,
  unnamedLede,
  unnamed,
  sorter,
  savings,
}: {
  title: string;
  description: string;
  overview: ReactNode;
  nav: ReactNode;
  selected: ReactNode;
  listTitle: ReactNode;
  listTools: ReactNode;
  createWhy: ReactNode;
  list: ReactNode;
  pots: ReactNode;
  unnamedTitle: string;
  unnamedLede: string;
  unnamed: ReactNode;
  sorter: ReactNode;
  savings: ReactNode;
}) {
  return (
    <div className="money-bank">
      <Workspace
        label={title}
        sideLabel={unnamedTitle}
        side={
          <>
            <Pane title={unnamedTitle}>
              <p className="money-bank__lede">{unnamedLede}</p>
              <div className="money-bank__rows">{unnamed}</div>
            </Pane>
            <div className="money-bank__part">{sorter}</div>
            <div className="money-bank__part">{savings}</div>
          </>
        }
      >
        <Pane title={title} level={1} sub={description} tools={overview}>
          <div className="money-bank__nav">{nav}</div>
        </Pane>
        <div className="money-bank__part">{selected}</div>
        <Pane title={listTitle} tools={<div className="money-bank__tools">{listTools}</div>} flush>
          {createWhy}
          <div className="money-bank__table">{list}</div>
        </Pane>
        <div className="money-bank__part">{pots}</div>
      </Workspace>
    </div>
  );
}
