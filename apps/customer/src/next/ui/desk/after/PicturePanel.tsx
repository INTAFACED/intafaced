/** What the window of a closed trade's picture holds. A file of its own, so that the desk stands without it. */
import { useEffect, useState } from 'react';
import type { Trade } from '../../../plug';
import { canCopy, canSave, copy, SIZES, useCard, type Shape } from '../../../base/card';
import { base, usePlug } from '../core';
import { ink } from '../look/ink';
import { Switch, Tabs } from '../look';

const SHAPES = ['Wide', 'Tall'] as const;
export function PicturePanel({ trade }: { trade: Trade }) {
  const [shape, setShape] = useState<(typeof SHAPES)[number]>('Wide'),
    [dollars, setDollars] = useState(false);
  const as: Shape = shape === 'Wide' ? 'wide' : 'tall',
    card = useCard(usePlug(), trade, ink, as, dollars),
    done = card.is === 'ready';
  const [copying, may] = useState(canCopy),
    [copied, tell] = useState(false),
    touch = matchMedia('(pointer: coarse)').matches,
    save = canSave();
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => tell(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const words = `${base(trade.market)} ${trade.side}, closed`;
  return (
    <>
      <div className="pictureBar">
        <Tabs items={SHAPES} value={shape} onChange={setShape} kind="segment" label="Shape" />
        <Switch label="With dollars" on={dollars} change={setDollars} />
        <i className="grow" />
        {!copying && (
          <span className="muted" role="status">
            Can’t copy here
          </span>
        )}
        {done && (!copying || !save) && <span className="muted">{touch ? 'Hold to save' : 'Drag to save'}</span>}
        {save && (
          <a className="minor" aria-disabled={!done} {...(done ? { href: card.url, download: card.name } : {})}>
            Save
          </a>
        )}
        {copying && (
          <button
            type="button"
            data-start
            className="primary"
            disabled={!done}
            onClick={() => {
              if (done)
                void copy(card.canvas).then(
                  () => tell(true),
                  () => may(false),
                );
            }}
          >
            <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
          </button>
        )}
      </div>
      <div className="pictureStage" data-shape={as} style={{ aspectRatio: SIZES[as].join('/') }}>
        {done ? (
          <img src={card.url} alt={words} draggable width={SIZES[as][0]} height={SIZES[as][1]} />
        ) : (
          <span className="muted" role="status">
            {card.is === 'none' ? card.why : 'Drawing…'}
          </span>
        )}
      </div>
    </>
  );
}
