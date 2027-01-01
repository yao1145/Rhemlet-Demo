import { BrandMark } from '../ui/Brand';
import { useCopy } from '../ui/i18n';
import { LoadingWave } from '../ui/loading-wave';
import './view-loading.css';

/**
 * Shown as the Suspense fallback while a view loads its lazy chunk.
 */
export function ViewLoading({ view }: { view: 'streaming' | 'guide' }) {
  const copy = useCopy();
  return (
    <div className="view-loading" role="status" aria-live="polite">
      <div className="view-loading-brand">
        <span className="view-loading-mark" aria-hidden="true">
          <BrandMark size={30} />
          <span>Rhemlet</span>
        </span>
        <LoadingWave size="feature" />
        <span className="view-loading-label">
          <i className="view-loading-dot" aria-hidden="true" />
          <span>{copy.viewLoading[view]}</span>
        </span>
      </div>
    </div>
  );
}
