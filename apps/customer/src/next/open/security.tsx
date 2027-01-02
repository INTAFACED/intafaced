/** What protects somebody's money and data here, and where it ends. The words and what holds each of them: `security-lines.ts`. */
import type { JSX } from 'react';
import { manualHref } from '../base/manual.ts';
import { STATUS } from '../base/open-pages.ts';
import { Words } from '../manual/Read.tsx';
import { FOUND, LIMITS, PARTS, STEPS } from './security-lines.ts';

const Facts = ({ of }: { of: readonly (readonly [says: string, more: string])[] }): JSX.Element => (
  <ul className="mn-facts op-facts">
    {of.map(([says, more]) => (
      <li key={says}>
        <strong>{says}</strong>
        <span>{more}</span>
      </li>
    ))}
  </ul>
);

export const Security = (): JSX.Element => (
  <article>
    <h1>Security</h1>
    <p className="mn-opens">
      What protects your money and your data here, and where that ends. Each protection has a test that a new version has to pass.
    </p>
    {PARTS.map(({ title, lines }) => (
      <section key={title}>
        <h2>{title}</h2>
        <Facts of={lines.map(({ says, more }) => [says, more] as const)} />
      </section>
    ))}
    <section>
      <h2>Where it ends</h2>
      <Facts of={LIMITS} />
    </section>
    <section>
      <h2>If something looks wrong</h2>
      <ol>
        {STEPS.map((one) => (
          <li key={one}>
            <Words of={one} to={(id) => location.assign(manualHref(id))} />
          </li>
        ))}
      </ol>
      <p className="op-ways">
        <a href={manualHref('protected')}>What a freeze stops, and what it doesn’t</a>
        <a href={STATUS}>Is everything working?</a>
      </p>
    </section>
    <section>
      <h2>If you find a security hole</h2>
      <ol>
        {FOUND.map((one) => (
          <li key={one}>{one}</li>
        ))}
      </ol>
    </section>
  </article>
);
