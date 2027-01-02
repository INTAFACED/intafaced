/** Two pages for anybody, at addresses of their own: whether INTAFACED works right now, and what protects people here. They need no account and nothing of the rest of the app, so they stand when that doesn't. */
import { useEffect, type JSX, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../base/fonts.css';
import '../boot.css';
import '../manual/manual.css';
import './open.css';
import { MANUAL } from '../base/manual.ts';
import { followChoice, speakChosen } from '../speech/app/follow.ts';
import { lang } from '../speech/lang.ts';
import { SECURITY, STATUS } from '../base/open-pages.ts';
import { Security } from './security.tsx';
import { Status } from './status.tsx';

function Frame({ name, children }: { name: string; children: ReactNode }): JSX.Element {
  useEffect(() => {
    document.title = `${name} · INTAFACED`;
  }, [name]);
  return (
    <div className="manual mn-alone op">
      <header>
        <a href="/">INTAFACED</a>
        <nav aria-label="Pages">
          <a href={STATUS} aria-current={name === 'Status' ? 'page' : undefined}>
            Status
          </a>
          <a href={SECURITY} aria-current={name === 'Security' ? 'page' : undefined}>
            Security
          </a>
          <a href={MANUAL}>Manual</a>
        </nav>
        <a href="/">Open the app</a>
      </header>
      <main>{children}</main>
    </div>
  );
}

export async function openPage(): Promise<void> {
  const element = document.getElementById('root');
  if (!element) throw new Error('Customer root element is missing');
  const root = createRoot(element),
    safe = location.pathname.startsWith(SECURITY);
  let drawn = 0;
  const draw = (): void =>
    root.render(
      <Frame key={drawn++} name={safe ? 'Security' : 'Status'}>
        {safe ? <Security /> : <Status />}
      </Frame>,
    );
  if (lang() !== 'en') await speakChosen();
  draw();
  followChoice(draw);
}
