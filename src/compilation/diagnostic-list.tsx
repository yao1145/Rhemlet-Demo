import type { Diagnostic, SourceRange } from '@rhemlet/engine';
import { formatLocalDiagnostic } from '@rhemlet/engine/observability';
import { useCopy, useLanguage } from '../ui/i18n';

export function DiagnosticList({ diagnostics, focusDiagnostic, emptyText }: {
  diagnostics: Diagnostic[];
  focusDiagnostic: (range: SourceRange) => void;
  emptyText?: string;
}) {
  const copy = useCopy().editor;
  const language = useLanguage();
  if (!diagnostics.length) return emptyText ? <p className="diagnostic-empty">{emptyText}</p> : null;
  return (
    <ul className="diagnostic-list">
      {diagnostics.map((d, index) => {
        const isWarn = d.severity === 'warning';
        return (
          <li key={`${d.code}-${d.range?.start ?? 0}-${index}`}>
            <button type="button" className="diagnostic-item" onClick={() => focusDiagnostic(d.range)} title={copy.locate}>
              <span className={`diag-severity diag-${isWarn ? 'warning' : 'error'}`}>{isWarn ? copy.warning : copy.error}</span>
              <span className="diag-message">{formatLocalDiagnostic(d, language)}</span>
              <span className="diag-position">{copy.position(d.line, d.column)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
