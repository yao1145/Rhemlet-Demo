import { codeHighlightAliases } from './vite.code-highlights.ts';
import { defineConfig } from 'vitest/config';
import { rhemlet } from '@rhemlet/engine/vite';
import { exportAssets } from './vite.export-assets.ts';
import { devMeta } from './vite.dev-meta.ts';
import { playgroundFonts } from './vite.fonts.ts';

export default defineConfig({
  resolve: { alias: codeHighlightAliases },
  plugins: [rhemlet({ includeMinimal: true, fonts: playgroundFonts }), devMeta(), exportAssets()],
  test: { include: ['tests/**/*.test.{ts,tsx}'], css: true },
});
