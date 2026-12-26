import { Children, useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { MaximizeIcon, MinimizeIcon } from '../ui/icons';
import './preview-fullscreen.css';

export interface PreviewFullscreenState {
  /** The pane that becomes fullscreen; it is never remounted. */
  paneRef: RefObject<HTMLElement | null>;
  /** Native fullscreen or the CSS fallback overlay is active. */
  fullscreen: boolean;
  /** The CSS fixed overlay is active because the Fullscreen API failed. */
  fallback: boolean;
  toggle(): void;
  exit(): void;
}

const nativeActive = (pane: HTMLElement | null) => pane !== null && document.fullscreenElement === pane;
const exitNative = (pane: HTMLElement | null) => {
  if (nativeActive(pane) && typeof document.exitFullscreen === 'function') void document.exitFullscreen().catch(() => {});
};

/** Promote the live preview pane to fullscreen without remounting it, with fixed CSS fallback. */
export function usePreviewFullscreen(enabled = true): PreviewFullscreenState {
  const paneRef = useRef<HTMLElement | null>(null);
  const [native, setNative] = useState(false);
  const [fallback, setFallback] = useState(false);

  const exit = useCallback(() => { setFallback(false); exitNative(paneRef.current); }, []);

  useEffect(() => {
    const sync = () => {
      const active = nativeActive(paneRef.current);
      setNative(active);
      if (active) setFallback(false);
    };
    document.addEventListener('fullscreenchange', sync);
    return () => { document.removeEventListener('fullscreenchange', sync); exitNative(paneRef.current); };
  }, []);

  useEffect(() => {
    if (!fallback && !native) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (fallback) setFallback(false); else exitNative(paneRef.current);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [fallback, native]);

  useEffect(() => { if (!enabled) exit(); }, [enabled, exit]);

  const toggle = useCallback(() => {
    const pane = paneRef.current;
    if (!pane) return;
    if (fallback) { setFallback(false); return; }
    if (nativeActive(pane)) { exitNative(pane); return; }
    if (typeof pane.requestFullscreen !== 'function') { setFallback(true); return; }
    try {
      void Promise.resolve(pane.requestFullscreen()).then(
        () => { setNative(true); setFallback(false); },
        () => setFallback(true),
      );
    } catch { setFallback(true); }
  }, [fallback]);

  return { paneRef, fullscreen: native || fallback, fallback, toggle, exit };
}

export interface PreviewFullscreenToggleProps {
  state: PreviewFullscreenState;
  enterLabel: string;
  exitLabel: string;
}

/** A transparent corner target lets touch users reveal or hide the actions. */
export function PreviewOverlayControls({ children, showLabel, hideLabel }: {
  children: ReactNode; showLabel: string; hideLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const actionsId = useId();
  if (!Children.toArray(children).length) return null;
  return (
    <div className="preview-overlay-controls" data-open={open}>
      <button type="button" className="preview-controls-reveal" aria-label={open ? hideLabel : showLabel}
        aria-expanded={open} aria-controls={actionsId} onClick={() => setOpen(v => !v)} />
      <div id={actionsId} className="preview-overlay-actions">{children}</div>
    </div>
  );
}

/** Fullscreen action inside the preview's floating controls. */
export function PreviewFullscreenToggle({ state, enterLabel, exitLabel }: PreviewFullscreenToggleProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const wasFallback = useRef(false);

  useEffect(() => {
    if (wasFallback.current && !state.fallback) buttonRef.current?.focus({ preventScroll: true });
    wasFallback.current = state.fallback;
  }, [state.fallback]);

  const label = state.fullscreen ? exitLabel : enterLabel;
  return (
    <button ref={buttonRef} type="button" className="preview-fullscreen-toggle"
      aria-label={label} title={label} onClick={state.toggle}>
      {state.fullscreen ? <MinimizeIcon /> : <MaximizeIcon />}
    </button>
  );
}
