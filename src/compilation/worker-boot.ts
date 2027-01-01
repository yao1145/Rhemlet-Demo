import { prefetchExample } from './early-example';

export type CompilerBackend = 'v2' | 'v3';
export const initialBackend: CompilerBackend = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('compiler') === 'v2' ? 'v2' : 'v3';

function createWorker(backend: CompilerBackend): Worker {
  if (typeof Worker === 'undefined') throw new Error('This browser does not support Web Workers');
  return backend === 'v3'
    ? new Worker(new URL('./local-compile-worker-v3.ts', import.meta.url), { type: 'module' })
    : new Worker(new URL('./local-compile-worker.ts', import.meta.url), { type: 'module' });
}

// Pre-spawn one spare Worker while the main graph loads.
let spare: Worker | undefined;
const discard = () => { spare?.terminate(); spare = undefined; };
if (typeof window !== 'undefined' && document.documentElement.dataset.page !== 'docs'
    && new URLSearchParams(window.location.search).get('view') !== 'guide') {
  try {
    spare = createWorker(initialBackend);
    spare.addEventListener('error', discard, { once: true });
  } catch { discard(); }
  prefetchExample(spare);
}

export function createCompileWorker(backend: CompilerBackend = initialBackend): Worker {
  if (backend !== initialBackend) discard();
  if (!spare) return createWorker(backend);
  const worker = spare;
  spare = undefined;
  worker.removeEventListener('error', discard);
  return worker;
}
