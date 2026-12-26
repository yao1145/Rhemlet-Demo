import type { LocalReactHost } from 'reactive-md/react';
import type { EditorComponentMode } from 'reactive-md-editor';
import { host } from 'virtual:reactive-md/host';
import { host as minimalHost } from 'virtual:reactive-md-minimal-host';

/** Swap only the base preset; discovered project packages and identities stay intact. */
export function getDemoHost(mode: EditorComponentMode = 'default'): LocalReactHost {
  return mode === 'minimal' ? minimalHost : host;
}
