import type { LocalCompileResponse } from 'reactive-md';
import type { LocalCompiledDocument } from './use-local-compilation';

export const CODE_HINTS = 'rmd-demo:code-hints';

/** Share the highlight filter with the Worker without pulling in the renderer. */
export function codeSnapshot(message: LocalCompileResponse): LocalCompiledDocument['nodes'] | undefined {
  if (!message.ok || !message.result?.ok) return;
  const { nodes } = message.result.document;
  if (nodes.length >= 200 && nodes.some(node => node.type === 'code' && node.lang)) return nodes;
}
