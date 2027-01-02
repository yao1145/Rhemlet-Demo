import { describe, expect, it, vi } from 'vitest';
import { type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSelectionStore, useSelectionOffset } from '../src/app/selection-store';
import { WorkbenchErrorBoundary, WorkbenchErrorFallback } from '../src/app/workbench-error-boundary';
import { DocumentTree } from '../src/documents/document-tree';
import { DeveloperTools } from '../src/developer/developer-tools';
import { COPY } from '../src/ui/i18n';

const REACT_MEMO_TYPE = Symbol.for('react.memo');

function renderOffset(read: () => number): number {
  let value = -1;
  function Probe() {
    value = read();
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return value;
}

describe('selection-store isolation', () => {
  it('stores cursor offset and ignores duplicate values', () => {
    const store = createSelectionStore(0);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    expect(store.get()).toBe(0);
    store.set(0);
    expect(listener).not.toHaveBeenCalled();

    store.set(14);
    expect(store.get()).toBe(14);
    expect(listener).toHaveBeenCalledTimes(1);

    store.set(14);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    store.set(28);
    expect(store.get()).toBe(28);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not subscribe or notify non-subscribing parents and inactive consumers', () => {
    const store = createSelectionStore(10);
    const subscribeSpy = vi.spyOn(store, 'subscribe');
    const parentRender = vi.fn();
    const siblingRender = vi.fn();

    function Parent() {
      parentRender();
      return (
        <div>
          <Sibling />
          <InactiveOutline />
        </div>
      );
    }

    function Sibling() {
      siblingRender();
      return <span>sibling</span>;
    }

    function InactiveOutline() {
      const offset = useSelectionOffset(store, false);
      return <span data-offset={offset} />;
    }

    const html = renderToStaticMarkup(<Parent />);
    expect(html).toContain('data-offset="0"');
    expect(parentRender).toHaveBeenCalledTimes(1);
    expect(siblingRender).toHaveBeenCalledTimes(1);

    store.set(42);
    expect(parentRender).toHaveBeenCalledTimes(1);
    expect(siblingRender).toHaveBeenCalledTimes(1);
    expect(subscribeSpy).not.toHaveBeenCalled();
    subscribeSpy.mockRestore();
  });

  it('returns 0 deterministically during SSR and when inactive or store is omitted', () => {
    const store = createSelectionStore(25);
    expect(renderOffset(() => useSelectionOffset(store, false))).toBe(0);
    expect(renderOffset(() => useSelectionOffset(undefined, true))).toBe(0);
    expect(renderOffset(() => useSelectionOffset(store, true))).toBe(0);
  });

  it('wraps DocumentTree and DeveloperTools in React.memo', () => {
    expect((DocumentTree as unknown as { $$typeof?: symbol }).$$typeof).toBe(REACT_MEMO_TYPE);
    expect((DeveloperTools as unknown as { $$typeof?: symbol }).$$typeof).toBe(REACT_MEMO_TYPE);
  });
});

describe('WorkbenchErrorBoundary', () => {
  it('derives error state and renders bilingual soft-reset fallback', () => {
    expect(WorkbenchErrorBoundary.getDerivedStateFromError()).toEqual({ hasError: true });

    for (const language of ['en', 'zh'] as const) {
      const html = renderToStaticMarkup(
        <WorkbenchErrorFallback language={language} onReset={() => {}} />,
      );
      expect(html).toContain('data-testid="workbench-error-boundary"');
      expect(html).toContain('role="alert"');
      expect(html).toContain(COPY[language].workbench.errorTitle);
      expect(html).toContain(COPY[language].workbench.errorBody);
      expect(html).toContain(COPY[language].workbench.reset);
      expect(html).toContain(COPY[language].content.reload);
    }
  });

  it('renders children when healthy and recovers via soft reset or resetKey change', () => {
    const onReset = vi.fn();
    const child: ReactNode = <div data-ok="true">ready</div>;
    const boundary = new WorkbenchErrorBoundary({
      language: 'en',
      resetKey: 'example:welcome:en',
      onReset,
      children: child,
    });
    expect(boundary.render()).toBe(child);

    const setState = vi.fn((next: { hasError: boolean }) => {
      boundary.state = next;
    });
    boundary.setState = setState as typeof boundary.setState;
    boundary.state = WorkbenchErrorBoundary.getDerivedStateFromError();

    const fallbackHtml = renderToStaticMarkup(boundary.render() as ReactElement);
    expect(fallbackHtml).toContain(COPY.en.workbench.reset);

    // Soft reset clears error state and invokes onReset without reloading the page.
    boundary.reset();
    expect(setState).toHaveBeenCalledWith({ hasError: false });
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(boundary.state.hasError).toBe(false);
    expect(boundary.render()).toBe(child);

    // Switching documents (resetKey change) also clears an active error boundary state.
    boundary.state = WorkbenchErrorBoundary.getDerivedStateFromError();
    const prevProps = boundary.props;
    Object.assign(boundary, { props: { ...prevProps, resetKey: 'example:author:en' } });
    boundary.componentDidUpdate(prevProps);
    expect(boundary.state.hasError).toBe(false);
    expect(boundary.render()).toBe(child);
  });
});
