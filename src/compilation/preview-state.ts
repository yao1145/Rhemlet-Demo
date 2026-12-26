import {
  applyLocalStateRetention,
  createLocalRuntime,
  planLocalStateRetention,
  updateLocalRuntime,
} from '@rhemlet/engine/react/prepared';
import type { LocalDocument, LocalRuntimeOptions, LocalValue } from '@rhemlet/engine';

/** Single Playground trial session; never writes to browser storage. */
export class PreviewStateSession {
  private saved: { document: LocalDocument; state: Readonly<Record<string, LocalValue>>; source: string } | null = null;
  private active: { token: object; source: string } | null = null;

  constructor(private retention = true) {}

  setRetention(enabled: boolean) { this.retention = enabled; }

  canPreview(document: LocalDocument, source: string): boolean {
    return this.saved !== null || document.source === source;
  }

  /** Expose state only when the active runtime matches the exact document source. */
  currentState(document: LocalDocument): Readonly<Record<string, LocalValue>> | null {
    return this.active?.source === document.source && this.saved?.source === document.source
      ? this.saved.state
      : null;
  }

  open(
    document: LocalDocument,
    runtimeOptions: Pick<LocalRuntimeOptions, 'documentId' | 'componentState' | 'componentStateStorage' | 'componentStateWriteDelayMs'> = {},
  ) {
    let currentDocument = document;
    const runtime = createLocalRuntime(document, runtimeOptions);
    if (this.retention && this.saved) {
      applyLocalStateRetention(runtime, planLocalStateRetention({
        previous: this.saved.document,
        state: this.saved.state,
        next: document,
      }));
    }
    const token = {};
    this.active = { token, source: document.source };
    const capture = () => {
      if (this.active?.token === token) {
        this.saved = { document: currentDocument, state: runtime.snapshot().state, source: currentDocument.source };
      }
    };
    capture();
    const unsubscribe = runtime.subscribe(capture);
    let released = false;
    return {
      runtime,
      update: (next: LocalDocument): boolean => {
        if (released || this.active?.token !== token || (!this.retention && next.source !== currentDocument.source)) {
          return false;
        }
        if (!updateLocalRuntime(runtime, next, { notify: false }).ok) return false;
        currentDocument = next;
        this.active.source = next.source;
        capture();
        return true;
      },
      release: () => {
        if (released) return;
        released = true;
        capture();
        unsubscribe();
        if (this.active?.token === token) this.active = null;
        runtime.dispose();
      },
    };
  }
}
