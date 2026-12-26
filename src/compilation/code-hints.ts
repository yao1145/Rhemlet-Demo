import { CODE_HINTS, codeSnapshot } from './code-hint-wire';
import type { LocalCompiledDocument } from './use-local-compilation';

type Receiver = typeof import('@rhemlet/engine/react/code-highlights').acceptLocalCodeHighlights;
type Hint = Parameters<Receiver>[1];
const loadReceiver = () => import('@rhemlet/engine/react/code-highlights').then(m => m.acceptLocalCodeHighlights);

/** Best-effort code highlight hints for the active Worker snapshot (lazy-loaded, max 8 queued). */
export function listenForCodeHints(worker: Worker, load: () => Promise<Receiver> = loadReceiver): void {
  let current: { id: number; next: number; nodes: WeakRef<LocalCompiledDocument['nodes']>; pending: Hint[] } | undefined;
  let accept: Receiver | undefined;
  let loading: Promise<void> | undefined;
  function start() {
    if (accept || loading) return;
    loading = load().then(receiver => {
      accept = receiver;
      const nodes = current?.nodes.deref();
      if (current && nodes) for (const hint of current.pending) receiver(nodes, hint);
    }).catch(() => { /* Network failure affects only hints. */ }).finally(() => {
      if (current) current.pending.length = 0;
      loading = undefined;
    });
  }
  worker.addEventListener('message', event => {
    const message = event.data;
    if (message?.kind === CODE_HINTS) {
      event.stopImmediatePropagation();
      if (!current || current.id !== message.requestId || current.next !== message.part) return;
      current.next++;
      const nodes = current.nodes.deref();
      if (!nodes) return;
      if (accept) accept(nodes, message.hints);
      else if (loading && current.pending.length < 8) current.pending.push(message.hints);
    } else if (message && typeof message.ok === 'boolean') {
      const nodes = codeSnapshot(message);
      current = nodes && typeof WeakRef !== 'undefined'
        ? { id: message.id, next: 0, nodes: new WeakRef(nodes), pending: [] }
        : undefined;
      if (current) start();
    }
  });
}
