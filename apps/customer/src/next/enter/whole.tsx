/** Around everything: when what holds the rooms breaks, nothing is left that could say so. A single room has a guard of its own (`ui/columns/guard.tsx`). */
import { Component, type ReactNode } from 'react';
import { stopped } from '../../app/stopped';

export class Whole extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError(): { broken: boolean } {
    return { broken: true };
  }
  override componentDidCatch(error: unknown): void {
    void stopped(error);
  }
  override render(): ReactNode {
    return this.state.broken ? null : this.props.children;
  }
}
