/** Who is paid, over everything that is said of the payment, and the one way out of it. */
import type { JSX } from 'react';
import { Letter } from '../family.tsx';

export const Top = ({ title, city, press, words }: { title: string; city?: string; press(): void; words: string }): JSX.Element => (
  <header>
    <Letter of={title} />
    <h2>
      {title}
      {city ? <span>{city}</span> : null}
    </h2>
    <button type="button" className="m-copy" onClick={press}>
      {words}
    </button>
  </header>
);
