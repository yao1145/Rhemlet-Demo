# Rhemlet Data Analysis Component Package

**English** · [中文](README-ch.md)

On-demand data analysis component preset package (`rhemlet-market/data-analysis`) built on the public `@rhemlet/engine` extension SDK (`>=0.12.2`). It pairs the thin engine kernel builtins (`select`, `derive`, `variance`, `stddev`, `median`, `quantile`) with read-only `kind: 'table'` component props for standard-curve calibration, scientific plotting, and RFC 4180 CSV export.

## Preset and Components

| Tag | ID | Purpose |
| --- | --- | --- |
| `<calibration-report>` | `rhemlet-market/calibration-report` | Equal-weight OLS linear fit (`y = mx + b`), inverse calibration with extrapolation warning, degenerate-state handling, residuals table, SVG plot, and CSV export. |
| `<scientific-chart>` | `rhemlet-market/scientific-chart` | SVG scatter plot with optional symmetric non-negative error bars, linear/log axes (with non-positive diagnostics), and `none` / `linear` / `poly2` / `poly3` curve fitting. |
| `<table-export>` | `rhemlet-market/table-export` | UTF-8 RFC 4180 CSV export with optional spreadsheet formula-injection protection (string cells only; numeric values including negatives are never rewritten). |

All three components declare typed `as const` props, `capabilities: { interactive: true, static: true, ssr: true, offline: true }`, bilingual authoring metadata (`en` / `zh`), and explicit `renderStatic` parity for SSR, static HTML, and print.

## Usage

```tsx
import { createReactHost } from '@rhemlet/engine/react';
import dataAnalysisReactPreset from 'rhemlet-data-analysis-package/react';

export const host = createReactHost({ presets: ['default', dataAnalysisReactPreset] });
export const { config, reactConfig, resources } = host;
```

Pass `host.config` (plain serializable data) to Workers, authoring tools, and `compileLocal`; pass `host.reactConfig` and `host.resources` to React rendering, SSR, and export.

Pure math, statistics, and CSV utilities are exported independently of React from `rhemlet-data-analysis-package/react`:

- `computeLinearFit(table, xCol, yCol, idCol?)`
- `predictLinearFit(fit, x)`
- `invertLinearFit(fit, reading, minAbsSlope?)`
- `computePolynomialFit(table, xCol, yCol, degree, idCol?)`
- `evaluatePolynomialFit(fit, x)`
- `prepareScientificSeries(table, options)`
- `serializeTableToCsv(table, options?)`
- `countSpreadsheetProtectedCells(table)`
- `buildResidualsTable(fit, xCol, yCol, idCol?)`

## Development

```sh
npm run typecheck
npm run build   # builds dist/node, dist/types, dist/sample.rmdc, dist/harness.html, dist/offline-export.html
npm test        # runs build + node --test test/analysis.test.mjs
```

CSS in `src/component.css` is scoped strictly under `.local-document .rhm-da-*` using Rhemlet semantic theme tokens, inlined into `dataAnalysisReactPreset` resources, and supports light/dark themes, 375px viewports, and `@media print`.
