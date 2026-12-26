/// <reference types="@rhemlet/engine/vite/client" />

declare module 'virtual:rhemlet-assets/*' {
  const value: string;
  export default value;
}

/*
 * `virtual:rhemlet/host`, `virtual:rhemlet/bundle`,
 * `virtual:rhemlet-minimal-host` and `virtual:rhemlet-minimal-bundle`
 * are declared by `@rhemlet/engine/vite/client`. Minimal modules need
 * `rhemlet({ includeMinimal: true })` in the Vite configuration.
 */
