/** What protects somebody's money and data here, and where it ends. The words and what holds each of them: `security-lines.ts`. */
import type { JSX } from 'react';
import { manualHref } from '../base/manual.ts';
import { STATUS } from '../base/open-pages.ts';
import { LIMITS, PARTS } from './security-lines.ts';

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
        <li>
          Open Search, type <code>freeze</code> and press Enter. Hold the button, and every device is signed out.
        </li>
        <li>
          Then type <code>somebody got in</code>. It shows what a stranger could have changed.
        </li>
        <li>Write to us from Help in the app. We never ask for a password, a code or recovery words.</li>
      </ol>
      <p className="op-ways">
        <a href={manualHref('protected')}>What a freeze stops, and what it doesn’t</a>
        <a href={STATUS}>Is everything working?</a>
      </p>
    </section>
  </article>
);
