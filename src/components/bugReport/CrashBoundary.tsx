import { Component, type ReactNode } from 'react';
import { recordError } from '../../lib/errorLog';
import { CrashScreen } from './CrashScreen';

interface CrashBoundaryProps {
  children: ReactNode;
  /** Whether the crash screen is the whole window, rather than one part of the page. */
  fullWindow?: boolean;
}

/**
 * Shows the crash screen when rendering `children` throws. (React only offers
 * this to class components.) It stays until remounted, so give it a `key` that
 * changes when the user moves on.
 */
export class CrashBoundary extends Component<CrashBoundaryProps, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch(error: unknown) {
    recordError(error, 'crash');
  }

  render() {
    if (this.state.crashed) return <CrashScreen fullWindow={this.props.fullWindow} />;
    return this.props.children;
  }
}
