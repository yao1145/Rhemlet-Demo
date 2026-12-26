import { startCompilerV3Worker } from '@rhemlet/engine/compiler/v3';
import type { LocalCompileWorkerScope } from '@rhemlet/engine';
import { CODE_HINTS, codeSnapshot } from './code-hint-wire';
import { workerOptions } from './worker-options';

let pending: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
const grammars = () => import('@rhemlet/engine/react/code-highlights').catch(() => null);
const scope: LocalCompileWorkerScope = {
  onmessage: null,
  postMessage(message) {
    self.postMessage(message);
    const nodes = codeSnapshot(message);
    if (!nodes) return;
    const { id } = message;
    const job = generation;
    pending = setTimeout(async () => {
      pending = undefined;
      const api = await grammars();
      if (!api?.prepareLocalCodeHighlights || job !== generation) return;
      const batches = api.prepareLocalCodeHighlights(nodes);
      let part = 0;
      const sendBatch = () => {
        if (job !== generation) return;
        const next = batches.next();
        if (next.done) return;
        self.postMessage({ kind: CODE_HINTS, requestId: id, part: part++, hints: next.value }, { transfer: [next.value.tape.buffer] });
        pending = setTimeout(sendBatch, 0);
      };
      sendBatch();
    }, 0);
  },
};
self.addEventListener('message', event => {
  generation++;
  clearTimeout(pending);
  const source = event.data?.source;
  if (typeof source === 'string' && source.length > 4096 && (source.includes('```') || source.includes('~~~'))) void grammars();
  scope.onmessage?.(event);
});
startCompilerV3Worker(scope, workerOptions);
