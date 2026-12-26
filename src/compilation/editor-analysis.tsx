import { useSyncExternalStore, type ReactNode } from 'react';
import type { AuthorAnalysis } from '@rhemlet/engine';

export interface EditorAnalysisEnvelope {
  source: string;
  optionsKey: string;
  analysis: AuthorAnalysis;
  documentKey: string;
  revision: number;
}

type Scope = Omit<EditorAnalysisEnvelope, 'analysis'>;

export function createEditorAnalysisChannel() {
  let current: EditorAnalysisEnvelope | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    publish: (next: EditorAnalysisEnvelope | null) => {
      if (current === next) return;
      current = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

export const editorAnalysisInScope = (value: EditorAnalysisEnvelope | null, scope: Scope | null) =>
  scope && value?.documentKey === scope.documentKey && value.revision === scope.revision
  && value.source === scope.source && value.optionsKey === scope.optionsKey ? value : null;

export function EditorAnalysisBridge({ channel, cached, scope, children }: {
  channel: ReturnType<typeof createEditorAnalysisChannel>;
  cached: EditorAnalysisEnvelope | null;
  scope: Scope | null;
  children(analysis: EditorAnalysisEnvelope | null): ReactNode;
}) {
  const latest = useSyncExternalStore(channel.subscribe, channel.read, channel.read);
  return children(editorAnalysisInScope(cached, scope) ?? editorAnalysisInScope(latest, scope));
}
