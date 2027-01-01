import { useCopy } from '../ui/i18n';
import './view-loading.css';

/**
 * Shown as the Suspense fallback while a view loads its lazy chunk.
 */
export function ViewLoading({ view }: { view: 'streaming' | 'guide' }) {
  const copy = useCopy();
  return (
    <div className="view-loading" role="status" aria-live="polite">
      <div className="view-loading-brand">
        <span className="view-loading-mark">Rhemlet</span>
        <span className="view-loading-label">{copy.viewLoading[view]}</span>
        <span className="loading-bar" aria-hidden="true" />
      </div>
    </div>
  );
}
