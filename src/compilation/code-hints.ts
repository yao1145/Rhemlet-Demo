import { CODE_HINTS, codeSnapshot } from './code-hint-wire';
import type { LocalCompiledDocument } from './use-local-compilation';

type Receiver = typeof import('reactive-md/react/code-highlights').acceptLocalCodeHighlights;
type Hint = Parameters<Receiver>[1];
const loadReceiver = () => import('reactive-md/react/code-highlights').then(module => module.acceptLocalCodeHighlights);

/** Optional, bounded best-effort work. Do not load grammar code for readers
 * who never open a document with a highlighted fence. One WeakRef and at
 * most 8 not-yet-applied packets belong only to the current Worker snapshot;
 * a stale or dropped hint simply uses the renderer's ordinary path. */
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
      if (current) current.pending.length = 0;
    }).catch(() => {
      if (current) current.pending.length = 0;
      // Network failure affects only hints, never the document or compiler.
    }).finally(() => { loading = undefined; });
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
