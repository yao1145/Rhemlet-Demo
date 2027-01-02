import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SELECTION_KEY,
  clearSavedDraft,
  removeDraft,
  savedDraft,
  writeDraft,
} from '../src/documents/workspace-storage';

interface HookState {
  refs: Array<{ current: unknown }>;
  callbacks: Array<{ deps: readonly unknown[]; fn: unknown }>;
  effects: Array<{ deps: readonly unknown[]; cleanup?: () => void; pending: boolean; fn: () => void | (() => void) }>;
  refIndex: number;
  cbIndex: number;
  effectIndex: number;
}

const sameDeps = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

function createHookRunner() {
  const state: HookState = { refs: [], callbacks: [], effects: [], refIndex: 0, cbIndex: 0, effectIndex: 0 };
  const reactMock = {
    useRef: <T,>(initial: T) => {
      const idx = state.refIndex++;
      if (!state.refs[idx]) state.refs[idx] = { current: initial };
      return state.refs[idx] as { current: T };
    },
    useCallback: <T,>(fn: T, deps: readonly unknown[]) => {
      const idx = state.cbIndex++;
      const existing = state.callbacks[idx];
      if (!existing || !sameDeps(existing.deps, deps)) {
        state.callbacks[idx] = { deps, fn };
      }
      return state.callbacks[idx].fn as T;
    },
    useEffect: (fn: () => void | (() => void), deps: readonly unknown[]) => {
      const idx = state.effectIndex++;
      const existing = state.effects[idx];
      if (!existing || !sameDeps(existing.deps, deps)) {
        state.effects[idx] = { deps, cleanup: existing?.cleanup, pending: true, fn };
      }
    },
  };
  return {
    reactMock,
    render<T>(run: () => T): T {
      state.refIndex = 0;
      state.cbIndex = 0;
      state.effectIndex = 0;
      const result = run();
      for (const effect of state.effects) {
        if (!effect.pending) continue;
        effect.cleanup?.();
        const cleanup = effect.fn();
        effect.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
        effect.pending = false;
      }
      return result;
    },
    unmount() {
      for (const effect of state.effects) {
        effect.cleanup?.();
        effect.cleanup = undefined;
      }
    },
  };
}

class MemoryStorage {
  readonly values = new Map<string, string>();
  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
  clear() { this.values.clear(); }
}

describe('draft persistence', () => {
  let storage: MemoryStorage;
  let windowTarget: EventTarget & { localStorage: MemoryStorage };
  let docTarget: EventTarget & { visibilityState: string };

  beforeEach(() => {
    vi.useFakeTimers();
    storage = new MemoryStorage();
    windowTarget = Object.assign(new EventTarget(), { localStorage: storage });
    docTarget = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    vi.stubGlobal('window', windowTarget);
    vi.stubGlobal('document', docTarget);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock('react');
    vi.resetModules();
  });

  it('stops dual-writing legacy unprefixed English keys while keeping legacy read and clear', () => {
    writeDraft(storage as unknown as Storage, 'en', 'welcome', '# Edited');
    expect(storage.values.get('rhemlet:local:source:en:welcome')).toBe('# Edited');
    expect(storage.values.has('rhemlet:local:source:welcome')).toBe(false);
    expect(storage.values.get(SELECTION_KEY)).toBe('welcome');

    storage.values.clear();
    storage.values.set('rhemlet:local:source:welcome', '# Legacy EN');
    expect(savedDraft('welcome', 'en')).toBe('# Legacy EN');

    removeDraft(storage as unknown as Storage, 'en', 'welcome');
    expect(storage.values.has('rhemlet:local:source:welcome')).toBe(false);
    expect(storage.values.has('rhemlet:local:source:en:welcome')).toBe(false);

    storage.values.set('rhemlet:local:source:en:welcome', '# Prefixed');
    storage.values.set('rhemlet:local:source:welcome', '# Legacy');
    clearSavedDraft('welcome', 'en');
    expect(storage.values.has('rhemlet:local:source:en:welcome')).toBe(false);
    expect(storage.values.has('rhemlet:local:source:welcome')).toBe(false);
  });

  it('never writes pristine examples to localStorage after timer elapses or pagehide', async () => {
    const runner = createHookRunner();
    vi.doMock('react', () => runner.reactMock);
    const { useDraftPersistence } = await import('../src/documents/use-draft-persistence');
    const library = { flush: vi.fn() };

    const handle = runner.render(() =>
      useDraftPersistence('example', 'welcome', '# Official', 'en', library, {
        dirty: false,
        officialSource: '# Official',
      }),
    );

    vi.advanceTimersByTime(1000);
    windowTarget.dispatchEvent(new Event('pagehide'));
    handle.flush();
    runner.unmount();

    expect(storage.values.size).toBe(0);
    expect(library.flush).toHaveBeenCalled();
  });

  it('persists user edits after 400 ms without dual-writing legacy English keys', async () => {
    const runner = createHookRunner();
    vi.doMock('react', () => runner.reactMock);
    const { useDraftPersistence } = await import('../src/documents/use-draft-persistence');
    const library = { flush: vi.fn() };

    runner.render(() =>
      useDraftPersistence('example', 'welcome', '# Official edited', 'en', library, {
        dirty: true,
        officialSource: '# Official',
      }),
    );

    expect(storage.values.size).toBe(0);
    vi.advanceTimersByTime(399);
    expect(storage.values.size).toBe(0);
    vi.advanceTimersByTime(1);

    expect(storage.values.get('rhemlet:local:source:en:welcome')).toBe('# Official edited');
    expect(storage.values.has('rhemlet:local:source:welcome')).toBe(false);
    expect(storage.values.get(SELECTION_KEY)).toBe('welcome');
    runner.unmount();
  });

  it('clears saved drafts (including legacy keys) when edited back to pristine and stays clean after timer', async () => {
    const runner = createHookRunner();
    vi.doMock('react', () => runner.reactMock);
    const { useDraftPersistence } = await import('../src/documents/use-draft-persistence');
    const library = { flush: vi.fn() };

    storage.values.set('rhemlet:local:source:en:welcome', '# Old edit');
    storage.values.set('rhemlet:local:source:welcome', '# Legacy edit');

    runner.render(() =>
      useDraftPersistence('example', 'welcome', '# New edit', 'en', library, {
        dirty: true,
        officialSource: '# Official',
      }),
    );

    runner.render(() =>
      useDraftPersistence('example', 'welcome', '# Official', 'en', library, {
        dirty: true,
        officialSource: '# Official',
      }),
    );

    expect(storage.values.has('rhemlet:local:source:en:welcome')).toBe(false);
    expect(storage.values.has('rhemlet:local:source:welcome')).toBe(false);

    vi.advanceTimersByTime(1000);
    windowTarget.dispatchEvent(new Event('pagehide'));
    runner.unmount();

    expect(storage.values.has('rhemlet:local:source:en:welcome')).toBe(false);
    expect(storage.values.has('rhemlet:local:source:welcome')).toBe(false);
  });

  it('cancels pending writes on restoreExample and stays clean after timer elapses', async () => {
    const runner = createHookRunner();
    vi.doMock('react', () => runner.reactMock);
    const { useDraftPersistence } = await import('../src/documents/use-draft-persistence');
    const library = { flush: vi.fn() };

    const handle = runner.render(() =>
      useDraftPersistence('example', 'controls-and-layout', '# Edited', 'en', library, {
        dirty: true,
        officialSource: '# Official',
      }),
    );

    // Simulate restoreExample(): cancel pending write, clear storage, reload official source with dirty: false.
    handle.cancel();
    clearSavedDraft('controls-and-layout', 'en');
    runner.render(() =>
      useDraftPersistence('example', 'controls-and-layout', '# Official', 'en', library, {
        dirty: false,
        officialSource: '# Official',
      }),
    );

    vi.advanceTimersByTime(1000);
    windowTarget.dispatchEvent(new Event('pagehide'));
    handle.flush();
    runner.unmount();

    expect(storage.values.has('rhemlet:local:source:en:controls-and-layout')).toBe(false);
    expect(storage.values.has('rhemlet:local:source:controls-and-layout')).toBe(false);
  });
});
