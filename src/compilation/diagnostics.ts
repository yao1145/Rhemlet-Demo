import type { Diagnostic } from '@rhemlet/engine';

export const hasSourceVersionError = (items: readonly Diagnostic[]): boolean =>
  items.some(item => item.severity === 'error' && item.code.startsWith('local.version.'));

export function unexpectedDiagnostic(error: unknown, formatMessage: (detail: string) => string): Diagnostic {
  return {
    code: 'demo.unexpected',
    message: formatMessage(error instanceof Error ? error.message : String(error)),
    severity: 'error',
    range: { start: 0, end: 0 },
    line: 1,
    column: 1,
  };
}

export function dedupeDiagnostics(items: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return items.filter(item => {
    const key = `${item.code}|${item.range?.start ?? -1}|${item.range?.end ?? -1}|${item.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
