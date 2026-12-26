import type { LocalReactHost } from '@rhemlet/engine/react';
import type { EditorComponentMode } from '@rhemlet/editor';
import { host } from 'virtual:rhemlet/host';
import { host as minimalHost } from 'virtual:rhemlet-minimal-host';

/** Swap only the base preset; discovered project packages and identities stay intact. */
export function getDemoHost(mode: EditorComponentMode = 'default'): LocalReactHost {
  return mode === 'minimal' ? minimalHost : host;
}
