/// <reference types="@rhemlet/engine/vite/client" />

declare module 'virtual:rhemlet-assets/*' {
  const value: string;
  export default value;
}

declare module 'virtual:rhemlet-export-profiles' {
  type Compilation = ReturnType<typeof import('@rhemlet/engine').compileLocal>;
  export const exportProfiles: null | {
    inspect(options: { source: string; compiled: Compilation; mode: 'static' | 'interactive';
      compileOptions: import('@rhemlet/engine').LocalCompileOptions;
      macroState?: import('@rhemlet/engine').LocalMacroStateFile }): {
      assembly: 'static' | 'basic' | 'standard'; hasMath: boolean; reason?: string;
    };
    core(): Promise<string>;
    math(): Promise<string>;
    runtime(): Promise<string>;
    notices(): Promise<string>;
  };
}

/*
 * `virtual:rhemlet/host`, `virtual:rhemlet/bundle`,
 * `virtual:rhemlet-minimal-host` and `virtual:rhemlet-minimal-bundle`
 * are declared by `@rhemlet/engine/vite/client`. Minimal modules need
 * `rhemlet({ includeMinimal: true })` in the Vite configuration.
 */
