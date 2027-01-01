import { Component, Suspense, type PropsWithChildren, type ReactNode } from 'react';
import { useCopy } from '../ui/i18n';
import { LoadingWave } from '../ui/loading-wave';

export function ContentLoading() {
  return <div className="preview-loading" role="status"><LoadingWave /><p>{useCopy().content.loading}</p></div>;
}

export function ContentLoadError() {
  const { content } = useCopy();
  return <div className="preview-loading content-load-error">
    <p role="alert">{content.failed}</p>
    <button type="button" className="button" onClick={() => window.location.reload()}>{content.reload}</button>
  </div>;
}

export class ContentLoadBoundary extends Component<PropsWithChildren<{ fallback?: ReactNode; errorFallback?: ReactNode }>> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    const { fallback = <ContentLoading />, errorFallback = <ContentLoadError />, children } = this.props;
    return this.state.failed ? errorFallback : <Suspense fallback={fallback}>{children}</Suspense>;
  }
}
