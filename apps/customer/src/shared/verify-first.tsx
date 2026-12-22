import { uiCopy } from './ui-copy';

export function VerifyFirstNote({ code }: { code?: string }) {
  const { Copy } = uiCopy.useCopy();
  return (
    <div data-testid="failure" className="lt-refusal" data-refusal="verify" data-code={code} role="status">
      <h3 className="lt-refusal-title">
        <Copy k="verifyFirstTitle" />
      </h3>
      <p className="lt-refusal-body">
        <Copy k="verifyFirst" />
      </p>
      <a className="lt-link" href="/verification">
        <Copy k="verifyNow" />
      </a>
    </div>
  );
}
