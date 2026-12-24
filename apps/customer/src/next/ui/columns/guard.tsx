/** Around one page: when it breaks, it alone goes dark and says so. Everything beside it goes on. */
import { Component, type ReactNode } from 'react';

export class Guard extends Component<{ close?: (() => void) | undefined; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  private last = 0;
  private again: number | undefined;
  static getDerivedStateFromError(): { broken: boolean } {
    return { broken: true };
  }
  /** The first time it starts again by itself. When that doesn't last a minute, the person decides. */
  override componentDidCatch(error: unknown): void {
    // Without this nobody but the person in front of it would know that a page stopped.
    reportError(error);
    const now = Date.now();
    if (now - this.last > 60_000) this.again = window.setTimeout(() => this.setState({ broken: false }), 700);
    this.last = now;
  }
  override componentWillUnmount(): void {
    clearTimeout(this.again);
  }
  override render(): ReactNode {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="broken" role="alert">
        <p>This page stopped. The rest goes on.</p>
        <button type="button" className="press" onClick={() => this.setState({ broken: false })}>
          Open it again
        </button>
        {this.props.close ? (
          <button type="button" className="press" onClick={this.props.close}>
            Close
          </button>
        ) : null}
      </div>
    );
  }
}
