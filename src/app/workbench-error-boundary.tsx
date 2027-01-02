import { Component, type PropsWithChildren } from 'react';
import { copyFor, type Language } from '../ui/i18n';

export interface WorkbenchErrorBoundaryProps extends PropsWithChildren {
  language: Language;
  resetKey?: string | number;
  onReset?(): void;
}

interface WorkbenchErrorBoundaryState {
  hasError: boolean;
}

export function WorkbenchErrorFallback({ language, onReset }: {
  language: Language;
  onReset(): void;
}) {
  const copy = copyFor(language);
  return (
    <div className="preview-loading content-load-error" role="alert" data-testid="workbench-error-boundary">
      <p>{copy.workbench.errorTitle}</p>
      <p>{copy.workbench.errorBody}</p>
      <div className="workbench-error-actions" style={{ display: 'flex', gap: 'var(--space-2)' }}>
        <button type="button" className="button" onClick={onReset}>{copy.workbench.reset}</button>
        <button type="button" className="button button-quiet" onClick={() => window.location.reload()}>
          {copy.content.reload}
        </button>
      </div>
    </div>
  );
}

export class WorkbenchErrorBoundary extends Component<WorkbenchErrorBoundaryProps, WorkbenchErrorBoundaryState> {
  state: WorkbenchErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): WorkbenchErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: WorkbenchErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  reset = () => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      return <WorkbenchErrorFallback language={this.props.language} onReset={this.reset} />;
    }
    return this.props.children;
  }
}
