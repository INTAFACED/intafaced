/** One thing they can do, in both products. */
import type { JSX } from 'react';
import { Sign } from '../columns/kit.tsx';
import type { Things } from './things.ts';

export const Rows = ({ of }: { of: Things }): JSX.Element => (
  <div className="rm-list">
    {of.all.map((one) => (
      <button key={one.id} type="button" className={`rm-do${one.on ? ' goes' : ''}`} disabled={!!one.off} onClick={one.go}>
        <Sign of={one.sign} />
        <span>
          <b>{one.title}</b>
          <small>{one.off ?? one.tells}</small>
        </span>
      </button>
    ))}
  </div>
);
